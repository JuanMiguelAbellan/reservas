import { afterAll, describe, expect, it } from 'vitest'
import { availableSlots, bookingByToken, cancelByToken, cancelForBusiness, createBooking, RateLimitedError, SlotUnavailableError } from '../../src/lib/booking'
import { query } from '../../src/lib/db'
import { closePool, futureWeekday, makeBusiness, uid } from './helpers'

afterAll(closePool)

const customer = () => ({ name: 'Cliente Prueba', email: `c-${uid()}@test.dev` })

describe('creating bookings', () => {
  it('books an offered slot, stores the confirmation email in the same transaction, and removes the slot', async () => {
    const { business, slug, serviceId } = await makeBusiness()
    const date = futureWeekday()
    const [first] = await availableSlots(business, { id: serviceId, name: 'Corte', duration_min: 60, buffer_min: 0, price_cents: 0 }, date)
    const booking = await createBooking({ businessSlug: slug, serviceId, startsAt: first!.start, ...customer() })
    expect(booking.cancelToken).toHaveLength(32)

    const emails = await query('SELECT kind, body FROM emails WHERE business_id = $1', [business.id])
    expect(emails.rows).toHaveLength(1)
    expect(emails.rows[0].kind).toBe('confirmation')
    expect(emails.rows[0].body).toContain(`/cancel/${booking.cancelToken}`)

    const after = await availableSlots(business, { id: serviceId, name: 'Corte', duration_min: 60, buffer_min: 0, price_cents: 0 }, date)
    expect(after.map((s) => s.start)).not.toContain(first!.start)
  })

  it('refuses a start time the business does not offer (outside hours, misaligned, past, unknown service)', async () => {
    const { slug, serviceId } = await makeBusiness()
    const date = futureWeekday()
    for (const startsAt of [`${date}T02:00:00.000Z`, `${date}T08:07:00.000Z`, '2020-01-06T08:00:00.000Z']) {
      await expect(createBooking({ businessSlug: slug, serviceId, startsAt, ...customer() })).rejects.toBeInstanceOf(SlotUnavailableError)
    }
    await expect(createBooking({ businessSlug: slug, serviceId: '00000000-0000-4000-8000-000000000000', startsAt: `${date}T08:00:00.000Z`, ...customer() })).rejects.toThrow('Servicio no encontrado')
  })

  it('a service from ANOTHER business cannot be booked through this one', async () => {
    const a = await makeBusiness()
    const b = await makeBusiness()
    const date = futureWeekday()
    await expect(createBooking({ businessSlug: a.slug, serviceId: b.serviceId, startsAt: `${date}T08:00:00.000Z`, ...customer() })).rejects.toThrow('Servicio no encontrado')
  })

  it('rate-limits repeated bookings by the same email', async () => {
    const { business, slug, serviceId } = await makeBusiness()
    const svc = { id: serviceId, name: 'Corte', duration_min: 60, buffer_min: 0, price_cents: 0 }
    // slots are 15 minutes apart and the service lasts 60, so take every 4th one to get bookings that do not overlap
    const slots = (await availableSlots(business, svc, futureWeekday())).filter((_, i) => i % 4 === 0)
    const same = { name: 'Spam', email: `spam-${uid()}@test.dev` }
    for (let i = 0; i < 5; i++) await createBooking({ businessSlug: slug, serviceId, startsAt: slots[i]!.start, ...same })
    await expect(createBooking({ businessSlug: slug, serviceId, startsAt: slots[5]!.start, ...same })).rejects.toBeInstanceOf(RateLimitedError)
  })
})

describe('double booking is impossible', () => {
  it('20 simultaneous requests for the same slot with one resource: exactly one wins', async () => {
    const { business, slug, serviceId } = await makeBusiness({ resources: 1 })
    const [slot] = await availableSlots(business, { id: serviceId, name: 'Corte', duration_min: 60, buffer_min: 0, price_cents: 0 }, futureWeekday())
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => createBooking({ businessSlug: slug, serviceId, startsAt: slot!.start, ...customer() })))
    const won = results.filter((r) => r.status === 'fulfilled')
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
    expect(won).toHaveLength(1)
    expect(lost).toHaveLength(19)
    expect(lost.every((r) => r.reason instanceof SlotUnavailableError)).toBe(true)
    const rows = await query("SELECT count(*)::int AS n FROM bookings WHERE business_id = $1 AND status = 'confirmed'", [business.id])
    expect(rows.rows[0].n).toBe(1)
  })

  it('20 simultaneous requests with 3 resources: exactly 3 win, each on a different resource', async () => {
    const { business, slug, serviceId } = await makeBusiness({ resources: 3 })
    const [slot] = await availableSlots(business, { id: serviceId, name: 'Corte', duration_min: 60, buffer_min: 0, price_cents: 0 }, futureWeekday())
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => createBooking({ businessSlug: slug, serviceId, startsAt: slot!.start, ...customer() })))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3)
    const used = await query("SELECT DISTINCT resource_id FROM bookings WHERE business_id = $1 AND status = 'confirmed'", [business.id])
    expect(used.rows).toHaveLength(3)
  })

  it('overlapping-but-not-identical bookings also collide (the database checks ranges, not just equal start times)', async () => {
    const { business, slug, serviceId } = await makeBusiness({ resources: 1, duration: 60 })
    const svc = { id: serviceId, name: 'Corte', duration_min: 60, buffer_min: 0, price_cents: 0 }
    const slots = await availableSlots(business, svc, futureWeekday())
    const nine = slots.find((s) => s.start.endsWith('07:00:00.000Z') || s.start.endsWith('08:00:00.000Z'))!
    await createBooking({ businessSlug: slug, serviceId, startsAt: nine.start, ...customer() })
    const half = new Date(new Date(nine.start).getTime() + 30 * 60_000).toISOString() // starts mid-way through the first booking
    await expect(createBooking({ businessSlug: slug, serviceId, startsAt: half, ...customer() })).rejects.toBeInstanceOf(SlotUnavailableError)
  })

  it('the constraint holds even when the application layer is bypassed (raw INSERT)', async () => {
    const { business, slug, serviceId } = await makeBusiness()
    const svc = { id: serviceId, name: 'Corte', duration_min: 60, buffer_min: 0, price_cents: 0 }
    const [slot] = await availableSlots(business, svc, futureWeekday())
    const b = await createBooking({ businessSlug: slug, serviceId, startsAt: slot!.start, ...customer() })
    const row = await query('SELECT resource_id, starts_at, ends_at, blocked_until FROM bookings WHERE id = $1', [b.id])
    const r = row.rows[0]
    await expect(
      query("INSERT INTO bookings (business_id, service_id, resource_id, starts_at, ends_at, blocked_until, customer_name, customer_email, cancel_token) VALUES ($1,$2,$3,$4,$5,$6,'x','x@x.dev',$7)", [business.id, serviceId, r.resource_id, r.starts_at, r.ends_at, r.blocked_until, `raw-${uid()}`]),
    ).rejects.toMatchObject({ code: '23P01' })
  })

  it('a cancelled booking frees the slot for someone else', async () => {
    const { business, slug, serviceId } = await makeBusiness()
    const svc = { id: serviceId, name: 'Corte', duration_min: 60, buffer_min: 0, price_cents: 0 }
    const [slot] = await availableSlots(business, svc, futureWeekday())
    const first = await createBooking({ businessSlug: slug, serviceId, startsAt: slot!.start, ...customer() })
    expect(await cancelByToken(first.cancelToken)).toBe('cancelled')
    await expect(createBooking({ businessSlug: slug, serviceId, startsAt: slot!.start, ...customer() })).resolves.toBeTruthy()
  })

  it('a service buffer keeps the next customer away until the resource is ready', async () => {
    const { business, slug, serviceId } = await makeBusiness({ buffer: 30, duration: 60 })
    const svc = { id: serviceId, name: 'Corte', duration_min: 60, buffer_min: 30, price_cents: 0 }
    const slots = await availableSlots(business, svc, futureWeekday())
    const first = slots[0]!
    await createBooking({ businessSlug: slug, serviceId, startsAt: first.start, ...customer() })
    const immediately = new Date(new Date(first.start).getTime() + 60 * 60_000).toISOString() // right when the customer leaves
    await expect(createBooking({ businessSlug: slug, serviceId, startsAt: immediately, ...customer() })).rejects.toBeInstanceOf(SlotUnavailableError)
    const ready = new Date(new Date(first.start).getTime() + 90 * 60_000).toISOString() // after the 30-min buffer
    await expect(createBooking({ businessSlug: slug, serviceId, startsAt: ready, ...customer() })).resolves.toBeTruthy()
  })
})

describe('cancellation', () => {
  it('customer cancels with the token; a second attempt is a no-op; the cancellation email is stored', async () => {
    const { business, slug, serviceId } = await makeBusiness()
    const [slot] = await availableSlots(business, { id: serviceId, name: 'Corte', duration_min: 60, buffer_min: 0, price_cents: 0 }, futureWeekday())
    const b = await createBooking({ businessSlug: slug, serviceId, startsAt: slot!.start, ...customer() })
    expect(await cancelByToken(b.cancelToken)).toBe('cancelled')
    expect(await cancelByToken(b.cancelToken)).toBe('already_cancelled')
    expect(await cancelByToken('not-a-real-token')).toBe('not_found')
    expect((await bookingByToken(b.cancelToken))?.status).toBe('cancelled')
    const kinds = (await query('SELECT kind FROM emails WHERE business_id = $1 ORDER BY created_at', [business.id])).rows.map((r) => r.kind)
    expect(kinds).toEqual(['confirmation', 'cancellation'])
  })

  it('a booking that already started cannot be cancelled', async () => {
    const { business, slug, serviceId } = await makeBusiness()
    const [slot] = await availableSlots(business, { id: serviceId, name: 'Corte', duration_min: 60, buffer_min: 0, price_cents: 0 }, futureWeekday())
    const b = await createBooking({ businessSlug: slug, serviceId, startsAt: slot!.start, ...customer() })
    expect(await cancelByToken(b.cancelToken, new Date(new Date(slot!.start).getTime() + 1000))).toBe('past')
  })

  it('an owner can cancel their own bookings but never another business\'s (tenant isolation)', async () => {
    const a = await makeBusiness()
    const b = await makeBusiness()
    const svc = (id: string) => ({ id, name: 'Corte', duration_min: 60, buffer_min: 0, price_cents: 0 })
    const [slot] = await availableSlots(b.business, svc(b.serviceId), futureWeekday())
    const booking = await createBooking({ businessSlug: b.slug, serviceId: b.serviceId, startsAt: slot!.start, ...customer() })
    expect(await cancelForBusiness(a.businessId, booking.id)).toBe(false) // A tries to cancel B's booking
    expect((await query('SELECT status FROM bookings WHERE id = $1', [booking.id])).rows[0].status).toBe('confirmed')
    expect(await cancelForBusiness(b.businessId, booking.id)).toBe(true)
  })
})
