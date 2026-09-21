-- Multi-business booking system. Everything a booking needs to be correct lives in the database:
-- the exclusion constraint below is what makes double-booking impossible, whatever the application does.

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,               -- sha256 of the cookie value: a DB leak does not leak live sessions
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

CREATE TABLE businesses (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slug               text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) BETWEEN 3 AND 40),
  name               text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  timezone           text NOT NULL,          -- IANA name, e.g. Europe/Madrid. Opening hours are wall-clock times in this zone.
  min_notice_minutes integer NOT NULL DEFAULT 60 CHECK (min_notice_minutes >= 0),
  max_advance_days   integer NOT NULL DEFAULT 60 CHECK (max_advance_days BETWEEN 1 AND 365),
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX businesses_owner_idx ON businesses (owner_id);

CREATE TABLE services (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id  uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  duration_min integer NOT NULL CHECK (duration_min BETWEEN 5 AND 480),
  buffer_min   integer NOT NULL DEFAULT 0 CHECK (buffer_min BETWEEN 0 AND 120),  -- cleaning / travel time after the service
  price_cents  integer NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  active       boolean NOT NULL DEFAULT true
);
CREATE INDEX services_business_idx ON services (business_id);

-- A resource is whatever can serve one customer at a time: a stylist, a court, a room.
CREATE TABLE resources (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  active      boolean NOT NULL DEFAULT true
);
CREATE INDEX resources_business_idx ON resources (business_id);

-- Weekly opening hours, wall-clock in the business timezone. weekday: 1 = Monday … 7 = Sunday (ISO).
-- Several rows per weekday are allowed (e.g. 09:00-14:00 and 16:00-20:00).
CREATE TABLE opening_hours (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  weekday     smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  opens       time NOT NULL,
  closes      time NOT NULL,
  CHECK (closes > opens)
);
CREATE INDEX opening_hours_business_idx ON opening_hours (business_id, weekday);

-- Holidays, sick days, maintenance. resource_id NULL = the whole business is closed.
CREATE TABLE time_off (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  resource_id uuid REFERENCES resources(id) ON DELETE CASCADE,
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL,
  reason      text NOT NULL DEFAULT '' CHECK (length(reason) <= 200),
  CHECK (ends_at > starts_at)
);
CREATE INDEX time_off_business_idx ON time_off (business_id, starts_at);

CREATE TABLE bookings (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id    uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  service_id     uuid NOT NULL REFERENCES services(id),
  resource_id    uuid NOT NULL REFERENCES resources(id),
  starts_at      timestamptz NOT NULL,
  ends_at        timestamptz NOT NULL,        -- when the customer is done
  blocked_until  timestamptz NOT NULL,        -- ends_at + the service's buffer: when the resource is free again
  customer_name  text NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 100),
  customer_email text NOT NULL CHECK (length(customer_email) BETWEEN 3 AND 254),
  status         text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  cancel_token   text NOT NULL UNIQUE,        -- unguessable capability for the customer's cancel link
  reminder_sent_at timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (blocked_until >= ends_at),
  -- The whole point: one resource cannot have two overlapping confirmed bookings. The database enforces it, so
  -- concurrent requests, retries and bugs in the application cannot produce a double booking.
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
    resource_id WITH =,
    tstzrange(starts_at, blocked_until) WITH &&
  ) WHERE (status = 'confirmed')
);
CREATE INDEX bookings_business_start_idx ON bookings (business_id, starts_at);
CREATE INDEX bookings_reminder_idx ON bookings (starts_at) WHERE status = 'confirmed' AND reminder_sent_at IS NULL;

-- Every email the system wants to send. Delivered by a provider if configured; always kept for the demo/outbox view.
CREATE TABLE emails (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid REFERENCES businesses(id) ON DELETE CASCADE,
  to_email    text NOT NULL,
  subject     text NOT NULL,
  body        text NOT NULL,
  kind        text NOT NULL,                  -- confirmation | cancellation | reminder
  delivery    text NOT NULL DEFAULT 'stored', -- stored | sent | failed
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX emails_business_idx ON emails (business_id, created_at DESC);
