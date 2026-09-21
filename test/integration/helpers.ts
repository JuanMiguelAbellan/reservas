import { randomBytes } from 'node:crypto'
import { pool, query } from '../../src/lib/db'
import { registerOwner } from '../../src/lib/business'
import { findBusiness } from '../../src/lib/booking'

export const uid = () => randomBytes(4).toString('hex')

/** A business with N resources, one 60-minute service, Mon–Fri 09:00–18:00 Madrid. Fresh slug/email per call. */
export async function makeBusiness(opts: { resources?: number; buffer?: number; duration?: number; tz?: string } = {}) {
  const id = uid()
  const { userId, businessId } = await registerOwner({ email: `owner-${id}@test.dev`, password: 'correct horse battery', businessName: `Negocio ${id}`, slug: `negocio-${id}`, timezone: opts.tz ?? 'Europe/Madrid' })
  const extra = (opts.resources ?? 1) - 1
  for (let i = 0; i < extra; i++) await query('INSERT INTO resources (business_id, name) VALUES ($1, $2)', [businessId, `Extra ${i + 1}`])
  const s = await query('INSERT INTO services (business_id, name, duration_min, buffer_min) VALUES ($1,$2,$3,$4) RETURNING id', [businessId, 'Corte', opts.duration ?? 60, opts.buffer ?? 0])
  const business = (await findBusiness(`negocio-${id}`))!
  return { userId, businessId, business, slug: business.slug, serviceId: s.rows[0].id as string }
}

/** A weekday a couple of weeks ahead, as YYYY-MM-DD, so booking is always in the future and inside the advance limit. */
export function futureWeekday(daysAhead = 14): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000)
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

export const closePool = () => pool().end()
