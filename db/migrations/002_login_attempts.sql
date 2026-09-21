-- Failed logins, to slow down password guessing per account (not per IP: IPs are shared and easy to rotate).
CREATE TABLE login_attempts (
  id    bigserial PRIMARY KEY,
  email text NOT NULL,
  at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_attempts_email_idx ON login_attempts (lower(email), at);
