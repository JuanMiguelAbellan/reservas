import { hashPassword, verifyPassword, dummyPasswordHash } from './auth'
import { isPgError, query, UNIQUE_VIOLATION, withTransaction } from './db'
import type { Business } from './booking'

export class ConflictError extends Error {}

export interface RegisterInput {
  email: string
  password: string
  businessName: string
  slug: string
  timezone: string
}

/** Create the owner, their business, a first resource and a Monday–Friday 09:00–18:00 schedule to edit later. */
export async function registerOwner(input: RegisterInput): Promise<{ userId: string; businessId: string }> {
  const passwordHash = await hashPassword(input.password)
  try {
    return await withTransaction(async (db) => {
      const u = await db.query('INSERT INTO users (email, password_hash) VALUES ($1,$2) RETURNING id', [input.email, passwordHash])
      const userId: string = u.rows[0].id
      const b = await db.query('INSERT INTO businesses (owner_id, slug, name, timezone) VALUES ($1,$2,$3,$4) RETURNING id', [userId, input.slug, input.businessName, input.timezone])
      const businessId: string = b.rows[0].id
      await db.query("INSERT INTO resources (business_id, name) VALUES ($1, 'Principal')", [businessId])
      for (const weekday of [1, 2, 3, 4, 5]) {
        await db.query("INSERT INTO opening_hours (business_id, weekday, opens, closes) VALUES ($1,$2,'09:00','18:00')", [businessId, weekday])
      }
      return { userId, businessId }
    })
  } catch (e) {
    if (isPgError(e, UNIQUE_VIOLATION)) {
      const constraint = (e as { constraint?: string }).constraint ?? ''
      throw new ConflictError(constraint.includes('slug') ? 'Ese nombre de página ya está en uso' : 'Ya existe una cuenta con ese email')
    }
    throw e
  }
}

export class TooManyAttemptsError extends Error {
  constructor() {
    super('Demasiados intentos fallidos; espera unos minutos')
  }
}

const MAX_FAILED_LOGINS = 10
const LOGIN_WINDOW_MINUTES = 15

/** Constant-work login: an unknown email costs the same as a wrong password, so timing does not reveal which accounts exist.
 *  After 10 failures in 15 minutes for the same email, further attempts are refused — even with the right password —
 *  until the window passes, which makes online guessing impractical. */
export async function authenticate(email: string, password: string): Promise<string | null> {
  const failed = await query("SELECT count(*)::int AS n FROM login_attempts WHERE lower(email) = lower($1) AND at > now() - make_interval(mins => $2)", [email, LOGIN_WINDOW_MINUTES])
  if (failed.rows[0].n >= MAX_FAILED_LOGINS) throw new TooManyAttemptsError()
  const r = await query('SELECT id, password_hash FROM users WHERE lower(email) = lower($1)', [email])
  const user = r.rows[0]
  const ok = await verifyPassword(password, user?.password_hash ?? (await dummyPasswordHash()))
  if (user && ok) return user.id
  await query('INSERT INTO login_attempts (email) VALUES ($1)', [email])
  return null
}

export async function businessOfOwner(userId: string): Promise<(Business & { owner_id: string }) | null> {
  const r = await query('SELECT id, owner_id, slug, name, timezone, min_notice_minutes, max_advance_days FROM businesses WHERE owner_id = $1 ORDER BY created_at LIMIT 1', [userId])
  return r.rows[0] ?? null
}

// ---- Everything below takes a businessId that comes from the SESSION, never from the request. Every statement
// ---- filters by it, so an id belonging to another business matches nothing.

export const listAllServices = async (businessId: string) =>
  (await query('SELECT id, name, duration_min, buffer_min, price_cents, active FROM services WHERE business_id = $1 ORDER BY active DESC, duration_min, name', [businessId])).rows

export async function addService(businessId: string, s: { name: string; durationMin: number; bufferMin: number; price: number }) {
  await query('INSERT INTO services (business_id, name, duration_min, buffer_min, price_cents) VALUES ($1,$2,$3,$4,$5)', [businessId, s.name, s.durationMin, s.bufferMin, Math.round(s.price * 100)])
}

export async function setServiceActive(businessId: string, serviceId: string, active: boolean): Promise<boolean> {
  return ((await query('UPDATE services SET active = $3 WHERE id = $1 AND business_id = $2', [serviceId, businessId, active])).rowCount ?? 0) > 0
}

export const listResources = async (businessId: string) => (await query('SELECT id, name, active FROM resources WHERE business_id = $1 ORDER BY name', [businessId])).rows

export async function addResource(businessId: string, name: string) {
  await query('INSERT INTO resources (business_id, name) VALUES ($1,$2)', [businessId, name])
}

export async function setResourceActive(businessId: string, resourceId: string, active: boolean): Promise<boolean> {
  return ((await query('UPDATE resources SET active = $3 WHERE id = $1 AND business_id = $2', [resourceId, businessId, active])).rowCount ?? 0) > 0
}

export interface DayHours {
  weekday: number
  intervals: { opens: string; closes: string }[]
}

export const getOpeningHours = async (businessId: string) =>
  (await query('SELECT weekday, to_char(opens, \'HH24:MI\') AS opens, to_char(closes, \'HH24:MI\') AS closes FROM opening_hours WHERE business_id = $1 ORDER BY weekday, opens', [businessId])).rows as { weekday: number; opens: string; closes: string }[]

export async function setOpeningHours(businessId: string, days: DayHours[]) {
  await withTransaction(async (db) => {
    await db.query('DELETE FROM opening_hours WHERE business_id = $1', [businessId])
    for (const d of days) for (const i of d.intervals) {
      await db.query('INSERT INTO opening_hours (business_id, weekday, opens, closes) VALUES ($1,$2,$3,$4)', [businessId, d.weekday, i.opens, i.closes])
    }
  })
}

export async function addTimeOff(businessId: string, t: { resourceId: string | null; startsAt: Date; endsAt: Date; reason: string }): Promise<{ conflicts: number }> {
  return withTransaction(async (db) => {
    if (t.resourceId) {
      const own = await db.query('SELECT 1 FROM resources WHERE id = $1 AND business_id = $2', [t.resourceId, businessId])
      if (!own.rowCount) throw new ConflictError('Recurso no encontrado')
    }
    await db.query('INSERT INTO time_off (business_id, resource_id, starts_at, ends_at, reason) VALUES ($1,$2,$3,$4,$5)', [businessId, t.resourceId, t.startsAt, t.endsAt, t.reason])
    // Existing bookings are NOT cancelled automatically — that is the owner's call — but we tell them how many collide.
    const c = await db.query(
      "SELECT count(*)::int AS n FROM bookings WHERE business_id = $1 AND status = 'confirmed' AND ($2::uuid IS NULL OR resource_id = $2) AND starts_at < $4 AND blocked_until > $3",
      [businessId, t.resourceId, t.startsAt, t.endsAt],
    )
    return { conflicts: c.rows[0].n }
  })
}

export const listTimeOff = async (businessId: string) =>
  (await query('SELECT t.id, t.starts_at, t.ends_at, t.reason, r.name AS resource_name FROM time_off t LEFT JOIN resources r ON r.id = t.resource_id WHERE t.business_id = $1 AND t.ends_at > now() ORDER BY t.starts_at', [businessId])).rows

export async function deleteTimeOff(businessId: string, id: string): Promise<boolean> {
  return ((await query('DELETE FROM time_off WHERE id = $1 AND business_id = $2', [id, businessId])).rowCount ?? 0) > 0
}

export const listUpcomingBookings = async (businessId: string, now = new Date()) =>
  (await query(
    `SELECT bk.id, bk.starts_at, bk.ends_at, bk.status, bk.customer_name, bk.customer_email, s.name AS service_name, r.name AS resource_name
       FROM bookings bk JOIN services s ON s.id = bk.service_id JOIN resources r ON r.id = bk.resource_id
      WHERE bk.business_id = $1 AND bk.ends_at > $2 ORDER BY bk.starts_at LIMIT 200`,
    [businessId, now],
  )).rows

export const listEmails = async (businessId: string) =>
  (await query('SELECT id, to_email, subject, body, kind, delivery, created_at FROM emails WHERE business_id = $1 ORDER BY created_at DESC LIMIT 50', [businessId])).rows
