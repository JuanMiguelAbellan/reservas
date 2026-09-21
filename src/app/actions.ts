'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { DateTime } from 'luxon'
import { z } from 'zod'
import { createSession, destroySession } from '@/lib/auth'
import { cancelByToken, cancelForBusiness, createBooking, NotFoundError, RateLimitedError, SlotUnavailableError } from '@/lib/booking'
import { addResource, addService, addTimeOff, authenticate, ConflictError, deleteTimeOff, registerOwner, setOpeningHours, setResourceActive, setServiceActive, TooManyAttemptsError, type DayHours } from '@/lib/business'
import { clearSessionCookie, requireOwner, sessionToken, setSessionCookie } from '@/lib/session'
import { bookingRequestSchema, loginSchema, registerSchema, serviceSchema, timeOffSchema } from '@/lib/validation'

const str = (f: FormData, k: string) => (typeof f.get(k) === 'string' ? (f.get(k) as string) : '')

// ---------------------------------------------------------------- accounts

export async function registerAction(form: FormData) {
  const parsed = registerSchema.safeParse({
    email: str(form, 'email'), password: str(form, 'password'), businessName: str(form, 'businessName'), slug: str(form, 'slug'), timezone: str(form, 'timezone'),
  })
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0])
    redirect(`/register?e=${({ email: 'invalid_email', password: 'weak_password', slug: 'invalid_slug', timezone: 'invalid_timezone' } as Record<string, string>)[field] ?? 'invalid_name'}`)
  }
  let userId: string
  try {
    userId = (await registerOwner(parsed.data)).userId
  } catch (e) {
    if (e instanceof ConflictError) redirect(`/register?e=${e.message.includes('cuenta') ? 'email_taken' : 'slug_taken'}`)
    throw e
  }
  const { token, expires } = await createSession(userId)
  await setSessionCookie(token, expires)
  redirect('/dashboard')
}

export async function loginAction(form: FormData) {
  const parsed = loginSchema.safeParse({ email: str(form, 'email'), password: str(form, 'password') })
  if (!parsed.success) redirect('/login?e=bad_credentials')
  let userId: string | null
  try {
    userId = await authenticate(parsed.data.email, parsed.data.password)
  } catch (e) {
    if (e instanceof TooManyAttemptsError) redirect('/login?e=too_many_attempts')
    throw e
  }
  if (!userId) redirect('/login?e=bad_credentials')
  const { token, expires } = await createSession(userId)
  await setSessionCookie(token, expires)
  redirect('/dashboard')
}

export async function logoutAction() {
  await destroySession(await sessionToken())
  await clearSessionCookie()
  redirect('/')
}

// ---------------------------------------------------------------- public booking

export type BookingResult = { ok: true; token: string } | { ok: false; error: string }

export async function createBookingAction(slug: string, input: { serviceId: string; startsAt: string; name: string; email: string }): Promise<BookingResult> {
  const parsed = bookingRequestSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'Revisa tu nombre y tu email.' }
  try {
    const b = await createBooking({ businessSlug: String(slug), ...parsed.data })
    return { ok: true, token: b.cancelToken }
  } catch (e) {
    if (e instanceof SlotUnavailableError || e instanceof RateLimitedError || e instanceof NotFoundError) return { ok: false, error: e.message }
    throw e
  }
}

export async function cancelByTokenAction(form: FormData) {
  const token = str(form, 'token')
  const result = await cancelByToken(token)
  redirect(`/cancel/${encodeURIComponent(token)}?r=${result}`)
}

// ---------------------------------------------------------------- dashboard (business always comes from the session)

export async function cancelBookingAction(form: FormData) {
  const { business } = await requireOwner()
  const ok = await cancelForBusiness(business.id, str(form, 'bookingId'))
  revalidatePath('/dashboard')
  redirect(`/dashboard?${ok ? 'ok=cancelled' : 'e=not_cancellable'}`)
}

export async function addServiceAction(form: FormData) {
  const { business } = await requireOwner()
  const parsed = serviceSchema.safeParse({ name: str(form, 'name'), durationMin: str(form, 'durationMin'), bufferMin: str(form, 'bufferMin') || '0', price: str(form, 'price') || '0' })
  if (!parsed.success) redirect('/dashboard/servicios?e=invalid')
  await addService(business.id, parsed.data)
  revalidatePath('/dashboard/servicios')
  redirect('/dashboard/servicios?ok=saved')
}

export async function toggleServiceAction(form: FormData) {
  const { business } = await requireOwner()
  await setServiceActive(business.id, str(form, 'id'), str(form, 'active') === 'true')
  revalidatePath('/dashboard/servicios')
  redirect('/dashboard/servicios?ok=saved')
}

export async function addResourceAction(form: FormData) {
  const { business } = await requireOwner()
  const name = z.string().trim().min(1).max(80).safeParse(str(form, 'name'))
  if (!name.success) redirect('/dashboard/horario?e=invalid')
  await addResource(business.id, name.data)
  redirect('/dashboard/horario?ok=saved')
}

export async function toggleResourceAction(form: FormData) {
  const { business } = await requireOwner()
  await setResourceActive(business.id, str(form, 'id'), str(form, 'active') === 'true')
  redirect('/dashboard/horario?ok=saved')
}

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)

export async function saveHoursAction(form: FormData) {
  const { business } = await requireOwner()
  const days: DayHours[] = []
  for (let weekday = 1; weekday <= 7; weekday++) {
    const intervals: DayHours['intervals'] = []
    for (const i of [0, 1]) {
      const opens = str(form, `h_${weekday}_${i}_opens`)
      const closes = str(form, `h_${weekday}_${i}_closes`)
      if (!opens && !closes) continue
      const o = hhmm.safeParse(opens)
      const c = hhmm.safeParse(closes)
      if (!o.success || !c.success || c.data <= o.data) redirect('/dashboard/horario?e=hours_invalid')
      intervals.push({ opens: o.data, closes: c.data })
    }
    if (intervals.length === 2 && intervals[1]!.opens < intervals[0]!.closes) redirect('/dashboard/horario?e=hours_invalid')
    days.push({ weekday, intervals })
  }
  await setOpeningHours(business.id, days)
  revalidatePath('/dashboard/horario')
  redirect('/dashboard/horario?ok=saved')
}

export async function addTimeOffAction(form: FormData) {
  const { business } = await requireOwner()
  // <input type="datetime-local"> has no timezone: it means wall-clock time at the business, so convert it there.
  const at = (k: string) => DateTime.fromISO(str(form, k), { zone: business.timezone }).toUTC().toISO()
  const resource = str(form, 'resourceId')
  const parsed = timeOffSchema.safeParse({ resourceId: resource || null, startsAt: at('startsAt'), endsAt: at('endsAt'), reason: str(form, 'reason') })
  if (!parsed.success || parsed.data.endsAt <= parsed.data.startsAt) redirect('/dashboard/ausencias?e=invalid')
  let conflicts: number
  try {
    ;({ conflicts } = await addTimeOff(business.id, { ...parsed.data, startsAt: new Date(parsed.data.startsAt), endsAt: new Date(parsed.data.endsAt) }))
  } catch (e) {
    if (e instanceof ConflictError) redirect('/dashboard/ausencias?e=invalid')
    throw e
  }
  revalidatePath('/dashboard/ausencias')
  redirect(`/dashboard/ausencias?${conflicts ? 'e=time_off_conflicts' : 'ok=time_off_ok'}`)
}

export async function deleteTimeOffAction(form: FormData) {
  const { business } = await requireOwner()
  await deleteTimeOff(business.id, str(form, 'id'))
  revalidatePath('/dashboard/ausencias')
  redirect('/dashboard/ausencias?ok=saved')
}
