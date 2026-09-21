import { afterAll, describe, expect, it } from 'vitest'
import { createSession, destroySession, hashPassword, userForSession, verifyPassword } from '../../src/lib/auth'
import { availableSlots, cancelByToken, createBooking, queueReminders } from '../../src/lib/booking'
import { addTimeOff, authenticate, ConflictError, addResource, deleteTimeOff, getOpeningHours, registerOwner, setOpeningHours, setResourceActive, setServiceActive } from '../../src/lib/business'
import { query } from '../../src/lib/db'
import { closePool, futureWeekday, makeBusiness, uid } from './helpers'

afterAll(closePool)

const svc = (id: string, over = {}) => ({ id, name: 'Corte', duration_min: 60, buffer_min: 0, price_cents: 0, ...over })
const who = () => ({ name: 'Cliente', email: `c-${uid()}@test.dev` })

describe('accounts and sessions', () => {
  it('hashes passwords with a per-password salt and verifies them', async () => {
    const a = await hashPassword('secret-password')
    const b = await hashPassword('secret-password')
    expect(a).not.toBe(b)
    expect(a.startsWith('scrypt$')).toBe(true)
    expect(await verifyPassword('secret-password', a)).toBe(true)
    expect(await verifyPassword('secret-passworD', a)).toBe(false)
    expect(await verifyPassword('x', 'garbage')).toBe(false)
  })

  it('registers, authenticates, and rejects wrong password / unknown email the same way', async () => {
    const id = uid()
    await registerOwner({ email: `Ana-${id}@Test.dev`, password: 'longenough1', businessName: 'Ana', slug: `ana-${id}`, timezone: 'Europe/Madrid' })
    expect(await authenticate(`ana-${id}@test.dev`, 'longenough1')).toBeTruthy() // email is case-insensitive
    expect(await authenticate(`ana-${id}@test.dev`, 'nope-nope-1')).toBeNull()
    expect(await authenticate(`ghost-${id}@test.dev`, 'longenough1')).toBeNull()
  })

  it('duplicate email or slug is a friendly conflict, and nothing half-created is left behind', async () => {
    const id = uid()
    const base = { email: `dup-${id}@test.dev`, password: 'longenough1', businessName: 'Dup', slug: `dup-${id}`, timezone: 'Europe/Madrid' }
    await registerOwner(base)
    await expect(registerOwner({ ...base, slug: `other-${id}` })).rejects.toThrow('Ya existe una cuenta')
    await expect(registerOwner({ ...base, email: `dup2-${id}@test.dev` })).rejects.toThrow('nombre de página')
    await expect(registerOwner({ ...base, email: `dup3-${id}@test.dev`, slug: `x-${id}` })).resolves.toBeTruthy()
    expect((await query('SELECT count(*)::int AS n FROM users WHERE email LIKE $1', [`dup2-${id}%`])).rows[0].n).toBe(0) // rolled back
  })

  it('sessions: only the hash is stored, they expire, and logout destroys them', async () => {
    const { userId } = await makeBusiness()
    const { token } = await createSession(userId)
    expect(await userForSession(token)).toMatchObject({ id: userId })
    expect((await query('SELECT count(*)::int AS n FROM sessions WHERE token_hash = $1', [token])).rows[0].n).toBe(0) // raw token is never stored
    expect(await userForSession('forged-token')).toBeNull()
    expect(await userForSession(undefined)).toBeNull()
    await query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE user_id = $1", [userId])
    expect(await userForSession(token)).toBeNull()
    const fresh = await createSession(userId)
    await destroySession(fresh.token)
    expect(await userForSession(fresh.token)).toBeNull()
  })
})

describe('tenant isolation on management operations', () => {
  it('cannot toggle another business\'s service or resource, or delete its time off', async () => {
    const a = await makeBusiness()
    const b = await makeBusiness()
    const bResource = (await query('SELECT id FROM resources WHERE business_id = $1', [b.businessId])).rows[0].id
    expect(await setServiceActive(a.businessId, b.serviceId, false)).toBe(false)
    expect(await setResourceActive(a.businessId, bResource, false)).toBe(false)
    await addTimeOff(b.businessId, { resourceId: null, startsAt: new Date(Date.now() + 864e5), endsAt: new Date(Date.now() + 2 * 864e5), reason: 'b' })
    const toId = (await query('SELECT id FROM time_off WHERE business_id = $1', [b.businessId])).rows[0].id
    expect(await deleteTimeOff(a.businessId, toId)).toBe(false)
    await expect(addTimeOff(a.businessId, { resourceId: bResource, startsAt: new Date(), endsAt: new Date(Date.now() + 1000), reason: '' })).rejects.toBeInstanceOf(ConflictError)
    expect((await query('SELECT active FROM services WHERE id = $1', [b.serviceId])).rows[0].active).toBe(true)
  })
})

describe('schedule management', () => {
  it('time off removes slots, a whole-business closure closes everything, and existing bookings are reported not cancelled', async () => {
    const { business, businessId, slug, serviceId } = await makeBusiness()
    const date = futureWeekday()
    const before = await availableSlots(business, svc(serviceId), date)
    const booked = await createBooking({ businessSlug: slug, serviceId, startsAt: before[0]!.start, ...who() })

    const start = new Date(new Date(`${date}T00:00:00Z`).getTime() - 3 * 3_600_000)
    const { conflicts } = await addTimeOff(businessId, { resourceId: null, startsAt: start, endsAt: new Date(start.getTime() + 30 * 3_600_000), reason: 'Vacaciones' })
    expect(conflicts).toBe(1)
    expect(await availableSlots(business, svc(serviceId), date)).toEqual([])
    expect((await query('SELECT status FROM bookings WHERE id = $1', [booked.id])).rows[0].status).toBe('confirmed')
  })

  it('a resource on leave leaves the others bookable', async () => {
    const { business, businessId, serviceId } = await makeBusiness({ resources: 2 })
    const date = futureWeekday()
    const [r1] = (await query('SELECT id FROM resources WHERE business_id = $1 ORDER BY name, id', [businessId])).rows
    const first = (await availableSlots(business, svc(serviceId), date))[0]!
    expect(first.resourceIds).toHaveLength(2)
    await addTimeOff(businessId, { resourceId: r1.id, startsAt: new Date(new Date(first.start).getTime() - 1000), endsAt: new Date(new Date(first.end).getTime() + 1000), reason: 'Baja' })
    const after = (await availableSlots(business, svc(serviceId), date)).find((s) => s.start === first.start)!
    expect(after.resourceIds).toEqual([(await query('SELECT id FROM resources WHERE business_id = $1 AND id <> $2', [businessId, r1.id])).rows[0].id])
  })

  it('adding a resource increases capacity; deactivating one reduces it', async () => {
    const { business, businessId, serviceId } = await makeBusiness()
    const date = futureWeekday()
    await addResource(businessId, 'Segunda silla')
    expect((await availableSlots(business, svc(serviceId), date))[0]!.resourceIds).toHaveLength(2)
    const second = (await query("SELECT id FROM resources WHERE business_id = $1 AND name = 'Segunda silla'", [businessId])).rows[0].id
    await setResourceActive(businessId, second, false)
    expect((await availableSlots(business, svc(serviceId), date))[0]!.resourceIds).toHaveLength(1)
  })

  it('replaces opening hours atomically', async () => {
    const { businessId } = await makeBusiness()
    await setOpeningHours(businessId, [{ weekday: 6, intervals: [{ opens: '10:00', closes: '14:00' }] }])
    expect(await getOpeningHours(businessId)).toEqual([{ weekday: 6, opens: '10:00', closes: '14:00' }])
    await expect(setOpeningHours(businessId, [{ weekday: 1, intervals: [{ opens: '18:00', closes: '09:00' }] }])).rejects.toThrow() // CHECK closes > opens
    expect(await getOpeningHours(businessId)).toHaveLength(1) // failed replacement rolled back, old hours intact
  })
})

describe('reminders', () => {
  async function bookInHours(hoursAhead: number, business: Awaited<ReturnType<typeof makeBusiness>>) {
    const b = await createBooking({ businessSlug: business.slug, serviceId: business.serviceId, startsAt: (await availableSlots(business.business, svc(business.serviceId), futureWeekday()))[0]!.start, ...who() })
    // move it to the desired moment relative to a fixed "now" so the test does not depend on the wall clock
    const at = new Date(NOW.getTime() + hoursAhead * 3_600_000)
    await query('UPDATE bookings SET starts_at = $2, ends_at = $2::timestamptz + interval \'1 hour\', blocked_until = $2::timestamptz + interval \'1 hour\' WHERE id = $1', [b.id, at])
    return b
  }
  const NOW = new Date('2030-01-01T10:00:00Z')

  it('queues one reminder per booking starting within 24h, ignoring later and cancelled ones, and never twice', async () => {
    const biz = await makeBusiness({ resources: 4 })
    const soon = await bookInHours(3, biz)
    const tomorrow = await bookInHours(23, biz)
    await bookInHours(30, biz) // outside the window
    const cancelled = await bookInHours(5, biz)
    await cancelByToken(cancelled.cancelToken, new Date('2020-01-01T00:00:00Z'))
    await bookInHours(-2, biz) // already started

    const n = await queueReminders(NOW)
    expect(n).toBe(2)
    expect(await queueReminders(NOW)).toBe(0) // idempotent
    const reminders = (await query("SELECT to_email FROM emails WHERE business_id = $1 AND kind = 'reminder'", [biz.businessId])).rows
    expect(reminders).toHaveLength(2)
    expect(soon.id).not.toBe(tomorrow.id)
  })

  it('two workers running at the same instant still send each reminder exactly once', async () => {
    const biz = await makeBusiness({ resources: 6 })
    for (let i = 0; i < 6; i++) await bookInHours(2 + i, biz)
    const counts = await Promise.all([queueReminders(NOW), queueReminders(NOW), queueReminders(NOW)])
    expect(counts.reduce((a, b) => a + b, 0)).toBe(6)
    expect((await query("SELECT count(*)::int AS n FROM emails WHERE business_id = $1 AND kind = 'reminder'", [biz.businessId])).rows[0].n).toBe(6)
  })
})

describe('login throttling', () => {
  it('locks an account after 10 failures, even for the right password, and does not lock other accounts', async () => {
    const id = uid()
    const email = `lock-${id}@test.dev`
    await registerOwner({ email, password: 'longenough1', businessName: 'Lock', slug: `lock-${id}`, timezone: 'Europe/Madrid' })
    const { TooManyAttemptsError } = await import('../../src/lib/business')
    for (let i = 0; i < 10; i++) expect(await authenticate(email, 'wrong-password')).toBeNull()
    await expect(authenticate(email, 'longenough1')).rejects.toBeInstanceOf(TooManyAttemptsError)
    const other = await makeBusiness()
    const otherEmail = (await query('SELECT email FROM users WHERE id = $1', [other.userId])).rows[0].email
    expect(await authenticate(otherEmail, 'correct horse battery')).toBe(other.userId)
    await query("UPDATE login_attempts SET at = now() - interval '16 minutes' WHERE lower(email) = lower($1)", [email])
    expect(await authenticate(email, 'longenough1')).toBeTruthy() // window passed
  })
})
