import { randomBytes } from 'node:crypto'
import { DateTime } from 'luxon'
import { EXCLUSION_VIOLATION, isPgError, query, withTransaction } from './db'
import { enqueueEmail } from './mail'
import { computeSlots, dayBounds, localDate, type BusyPeriod, type Slot } from './slots'

export interface Business {
  id: string
  slug: string
  name: string
  timezone: string
  min_notice_minutes: number
  max_advance_days: number
}

export interface Service {
  id: string
  name: string
  duration_min: number
  buffer_min: number
  price_cents: number
}

export async function findBusiness(slug: string): Promise<Business | null> {
  const r = await query<Business>('SELECT id, slug, name, timezone, min_notice_minutes, max_advance_days FROM businesses WHERE slug = $1', [slug])
  return r.rows[0] ?? null
}

export async function listServices(businessId: string): Promise<Service[]> {
  const r = await query<Service>('SELECT id, name, duration_min, buffer_min, price_cents FROM services WHERE business_id = $1 AND active ORDER BY duration_min, name', [businessId])
  return r.rows
}

/** Free slots for one service on one local day, computed from what is in the database right now. */
export async function availableSlots(business: Business, service: Service, date: string, now = new Date()): Promise<Slot[]> {
  const { start, end } = dayBounds(date, business.timezone)
  // Load every booking / closure that can touch the day, including a booking that started the evening before and whose
  // buffer runs into it. The longest possible buffer is 120 minutes, hence the 3-hour margin.
  const margin = 3 * 3_600_000
  const from = new Date(start.getTime() - margin)
  const to = new Date(end.getTime() + margin)
  const [hours, resources, bookings, timeOff] = await Promise.all([
    query('SELECT weekday, opens::text, closes::text FROM opening_hours WHERE business_id = $1', [business.id]),
    query('SELECT id FROM resources WHERE business_id = $1 AND active ORDER BY name, id', [business.id]),
    query("SELECT resource_id, starts_at, blocked_until FROM bookings WHERE business_id = $1 AND status = 'confirmed' AND starts_at < $3 AND blocked_until > $2", [business.id, from, to]),
    query('SELECT resource_id, starts_at, ends_at FROM time_off WHERE business_id = $1 AND starts_at < $3 AND ends_at > $2', [business.id, from, to]),
  ])
  const busy: BusyPeriod[] = [
    ...bookings.rows.map((b) => ({ resourceId: b.resource_id as string, start: b.starts_at as Date, end: b.blocked_until as Date })),
    ...timeOff.rows.map((t) => ({ resourceId: t.resource_id as string | null, start: t.starts_at as Date, end: t.ends_at as Date })),
  ]
  return computeSlots({
    timezone: business.timezone,
    date,
    openingHours: hours.rows,
    service: { durationMin: service.duration_min, bufferMin: service.buffer_min },
    resourceIds: resources.rows.map((r) => r.id),
    busy,
    now,
    minNoticeMinutes: business.min_notice_minutes,
    maxAdvanceDays: business.max_advance_days,
  })
}

export class SlotUnavailableError extends Error {
  constructor() {
    super('Ese hueco ya no está disponible')
  }
}
export class RateLimitedError extends Error {
  constructor() {
    super('Demasiadas reservas seguidas con este email; inténtalo más tarde')
  }
}
export class NotFoundError extends Error {}

export interface BookingRequest {
  businessSlug: string
  serviceId: string
  startsAt: string
  name: string
  email: string
}

export interface CreatedBooking {
  id: string
  cancelToken: string
  resourceName: string
  startsAt: Date
  endsAt: Date
}

const MAX_BOOKINGS_PER_EMAIL_PER_HOUR = 5

export async function createBooking(req: BookingRequest, now = new Date()): Promise<CreatedBooking> {
  const business = await findBusiness(req.businessSlug)
  if (!business) throw new NotFoundError('Negocio no encontrado')
  const svc = await query<Service>('SELECT id, name, duration_min, buffer_min, price_cents FROM services WHERE id = $1 AND business_id = $2 AND active', [req.serviceId, business.id])
  const service = svc.rows[0]
  if (!service) throw new NotFoundError('Servicio no encontrado')

  const recent = await query("SELECT count(*)::int AS n FROM bookings WHERE business_id = $1 AND lower(customer_email) = lower($2) AND created_at > now() - interval '1 hour'", [business.id, req.email])
  if (recent.rows[0].n >= MAX_BOOKINGS_PER_EMAIL_PER_HOUR) throw new RateLimitedError()

  // The requested start must be one of the slots the business actually offers right now. This single check covers
  // opening hours, minimum notice, the advance limit, closures and existing bookings — the client is never trusted.
  const startsAt = new Date(req.startsAt)
  const slots = await availableSlots(business, service, localDate(startsAt, business.timezone), now)
  const slot = slots.find((s) => new Date(s.start).getTime() === startsAt.getTime())
  if (!slot) throw new SlotUnavailableError()

  const endsAt = new Date(startsAt.getTime() + service.duration_min * 60_000)
  const blockedUntil = new Date(endsAt.getTime() + service.buffer_min * 60_000)

  // The slot said these resources were free a moment ago; someone else may have taken one since. Try each in turn —
  // the exclusion constraint is the referee, so exactly one of any number of simultaneous requests wins a resource.
  for (const resourceId of slot.resourceIds) {
    try {
      return await withTransaction(async (db) => {
        // Serialise competing attempts on this resource. Without this, two transactions inserting overlapping ranges at
        // the same moment each wait for the other's uncommitted row and Postgres breaks the tie with a deadlock error
        // (40P01) after deadlock_timeout (1 s) — measured: 19 of 20 racers failed that way and the test took 19 s. With the
        // row lock the loser simply queues, then gets the clean exclusion_violation immediately. The constraint remains
        // the actual guarantee; the lock only makes losing fast and predictable.
        await db.query('SELECT 1 FROM resources WHERE id = $1 FOR NO KEY UPDATE', [resourceId])
        const cancelToken = randomBytes(24).toString('base64url')
        const ins = await db.query(
          `INSERT INTO bookings (business_id, service_id, resource_id, starts_at, ends_at, blocked_until, customer_name, customer_email, cancel_token)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, (SELECT name FROM resources WHERE id = $3) AS resource_name`,
          [business.id, service.id, resourceId, startsAt, endsAt, blockedUntil, req.name, req.email, cancelToken],
        )
        await enqueueEmail(db, {
          businessId: business.id,
          to: req.email,
          kind: 'confirmation',
          subject: `Reserva confirmada: ${service.name} en ${business.name}`,
          body: confirmationBody(business, service.name, startsAt, req.name, cancelToken),
        })
        return { id: ins.rows[0].id, cancelToken, resourceName: ins.rows[0].resource_name, startsAt, endsAt }
      })
    } catch (e) {
      if (isPgError(e, EXCLUSION_VIOLATION)) continue
      throw e
    }
  }
  throw new SlotUnavailableError()
}

export function formatLocal(instant: Date, timezone: string): string {
  return DateTime.fromJSDate(instant, { zone: timezone }).setLocale('es').toFormat("cccc d 'de' LLLL 'a las' HH:mm")
}

function confirmationBody(b: Business, serviceName: string, startsAt: Date, name: string, token: string): string {
  const base = process.env.APP_URL ?? 'http://localhost:3000'
  return `Hola ${name},\n\nTu reserva de "${serviceName}" en ${b.name} está confirmada para el ${formatLocal(startsAt, b.timezone)} (hora de ${b.timezone}).\n\nSi no puedes venir, cancélala aquí: ${base}/cancel/${token}\n`
}

export interface BookingView {
  id: string
  status: string
  startsAt: Date
  endsAt: Date
  customerName: string
  serviceName: string
  resourceName: string
  businessName: string
  businessSlug: string
  timezone: string
}

export async function bookingByToken(token: string): Promise<BookingView | null> {
  const r = await query(
    `SELECT bk.id, bk.status, bk.starts_at, bk.ends_at, bk.customer_name, s.name AS service_name, r.name AS resource_name,
            b.name AS business_name, b.slug, b.timezone
       FROM bookings bk JOIN services s ON s.id = bk.service_id JOIN resources r ON r.id = bk.resource_id JOIN businesses b ON b.id = bk.business_id
      WHERE bk.cancel_token = $1`,
    [token],
  )
  const x = r.rows[0]
  return x && { id: x.id, status: x.status, startsAt: x.starts_at, endsAt: x.ends_at, customerName: x.customer_name, serviceName: x.service_name, resourceName: x.resource_name, businessName: x.business_name, businessSlug: x.slug, timezone: x.timezone }
}

/** Customer-side cancellation via the unguessable token from the email. Past bookings cannot be cancelled. */
export async function cancelByToken(token: string, now = new Date()): Promise<'cancelled' | 'already_cancelled' | 'past' | 'not_found'> {
  return withTransaction(async (db) => {
    const r = await db.query(
      `SELECT bk.id, bk.status, bk.starts_at, bk.customer_email, bk.business_id, b.name, b.timezone, s.name AS service_name
         FROM bookings bk JOIN businesses b ON b.id = bk.business_id JOIN services s ON s.id = bk.service_id
        WHERE bk.cancel_token = $1 FOR UPDATE OF bk`,
      [token],
    )
    const bk = r.rows[0]
    if (!bk) return 'not_found'
    if (bk.status === 'cancelled') return 'already_cancelled'
    if (bk.starts_at <= now) return 'past'
    await db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [bk.id])
    await enqueueEmail(db, cancellationEmail(bk))
    return 'cancelled'
  })
}

/** Owner-side cancellation. The business id in the WHERE clause is the tenant boundary: another business's booking id
 *  simply matches nothing. */
export async function cancelForBusiness(businessId: string, bookingId: string, now = new Date()): Promise<boolean> {
  return withTransaction(async (db) => {
    const r = await db.query(
      `UPDATE bookings bk SET status = 'cancelled'
         FROM businesses b, services s
        WHERE bk.id = $1 AND bk.business_id = $2 AND bk.status = 'confirmed' AND bk.starts_at > $3 AND b.id = bk.business_id AND s.id = bk.service_id
        RETURNING bk.customer_email, bk.starts_at, bk.business_id, b.name, b.timezone, s.name AS service_name`,
      [bookingId, businessId, now],
    )
    if (!r.rows[0]) return false
    await enqueueEmail(db, cancellationEmail(r.rows[0]))
    return true
  })
}

function cancellationEmail(bk: { customer_email: string; starts_at: Date; business_id: string; name: string; timezone: string; service_name: string }) {
  return {
    businessId: bk.business_id,
    to: bk.customer_email,
    kind: 'cancellation' as const,
    subject: `Reserva cancelada: ${bk.service_name} en ${bk.name}`,
    body: `Tu reserva de "${bk.service_name}" en ${bk.name} del ${formatLocal(bk.starts_at, bk.timezone)} ha sido cancelada.\n`,
  }
}

/** Queue a reminder for every confirmed booking starting within `windowHours`. Each booking is claimed atomically
 *  (UPDATE … RETURNING inside a SKIP LOCKED subquery) so running the job twice, or two instances at once, never
 *  produces two reminders. */
export async function queueReminders(now = new Date(), windowHours = 24): Promise<number> {
  return withTransaction(async (db) => {
    const claimed = await db.query(
      `UPDATE bookings SET reminder_sent_at = $1
        WHERE id IN (
          SELECT id FROM bookings WHERE status = 'confirmed' AND reminder_sent_at IS NULL AND starts_at > $1 AND starts_at <= $2
          FOR UPDATE SKIP LOCKED
        )
        RETURNING id, business_id, customer_name, customer_email, starts_at, service_id, cancel_token`,
      [now, new Date(now.getTime() + windowHours * 3_600_000)],
    )
    const base = process.env.APP_URL ?? 'http://localhost:3000'
    for (const bk of claimed.rows) {
      const info = await db.query('SELECT b.name, b.timezone, s.name AS service_name FROM businesses b, services s WHERE b.id = $1 AND s.id = $2', [bk.business_id, bk.service_id])
      const { name, timezone, service_name } = info.rows[0]
      await enqueueEmail(db, {
        businessId: bk.business_id,
        to: bk.customer_email,
        kind: 'reminder',
        subject: `Recordatorio: ${service_name} en ${name}`,
        body: `Hola ${bk.customer_name}, te recordamos tu cita de "${service_name}" en ${name}: ${formatLocal(bk.starts_at, timezone)}.\nCancelar: ${base}/cancel/${bk.cancel_token}\n`,
      })
    }
    return claimed.rowCount ?? 0
  })
}
