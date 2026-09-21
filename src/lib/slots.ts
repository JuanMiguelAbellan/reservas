import { DateTime } from 'luxon'

/**
 * Pure availability computation — no database, no clock, no I/O — so every edge case (daylight-saving days,
 * buffers, closing time, minimum notice) can be tested exhaustively.
 *
 * All decisions are made in the business's timezone: opening hours are wall-clock ("09:00") and only become
 * instants once the calendar day is known. Everything that leaves this module is an absolute instant (ISO, UTC).
 */

export interface OpeningInterval {
  weekday: number // 1 = Monday … 7 = Sunday (ISO, same as luxon)
  opens: string // "HH:mm" or "HH:mm:ss"
  closes: string
}

/** A period during which a resource cannot start a new booking. resourceId null = every resource (business closed). */
export interface BusyPeriod {
  resourceId: string | null
  start: Date
  end: Date
}

export interface SlotQuery {
  timezone: string
  date: string // YYYY-MM-DD, a calendar day in the business timezone
  openingHours: OpeningInterval[]
  service: { durationMin: number; bufferMin: number }
  resourceIds: string[]
  busy: BusyPeriod[]
  now: Date
  minNoticeMinutes: number
  maxAdvanceDays: number
  stepMin?: number
}

export interface Slot {
  start: string // ISO instant (UTC)
  end: string
  resourceIds: string[] // resources free for the whole [start, end + buffer)
}

const DEFAULT_STEP_MIN = 15

export function isValidTimezone(tz: string): boolean {
  return DateTime.local().setZone(tz).isValid
}

function wallClock(date: string, time: string, zone: string): DateTime {
  const [h = '0', m = '0', s = '0'] = time.split(':')
  return DateTime.fromObject(
    { ...DateTime.fromISO(date, { zone }).toObject(), hour: Number(h), minute: Number(m), second: Number(s), millisecond: 0 },
    { zone },
  )
}

export function computeSlots(q: SlotQuery): Slot[] {
  const day = DateTime.fromISO(q.date, { zone: q.timezone })
  if (!day.isValid) throw new Error(`invalid date or timezone: ${q.date} / ${q.timezone}`)

  const today = DateTime.fromJSDate(q.now, { zone: q.timezone }).startOf('day')
  const lastBookable = today.plus({ days: q.maxAdvanceDays })
  if (day < today || day > lastBookable) return []

  const earliestStart = q.now.getTime() + q.minNoticeMinutes * 60_000
  const step = (q.stepMin ?? DEFAULT_STEP_MIN) * 60_000
  const duration = q.service.durationMin * 60_000
  const buffer = q.service.bufferMin * 60_000

  const slots = new Map<number, Slot>() // keyed by start instant: overlapping intervals must not duplicate a slot
  for (const interval of q.openingHours.filter((i) => i.weekday === day.weekday)) {
    const opens = wallClock(q.date, interval.opens, q.timezone).toMillis()
    const closes = wallClock(q.date, interval.closes, q.timezone).toMillis()
    // Steps are counted in real elapsed time from opening, so a DST change inside the interval shortens or
    // lengthens the day honestly instead of producing slots that do not exist (or skipping ones that do).
    for (let start = opens; start + duration <= closes; start += step) {
      if (start < earliestStart || slots.has(start)) continue
      const blockedUntil = start + duration + buffer
      const free = q.resourceIds.filter(
        (id) => !q.busy.some((b) => (b.resourceId === null || b.resourceId === id) && start < b.end.getTime() && b.start.getTime() < blockedUntil),
      )
      if (free.length) {
        slots.set(start, { start: new Date(start).toISOString(), end: new Date(start + duration).toISOString(), resourceIds: free })
      }
    }
  }
  return [...slots.values()].sort((a, b) => a.start.localeCompare(b.start))
}

/** Local calendar day (YYYY-MM-DD) of an instant in the business timezone. */
export function localDate(instant: Date, timezone: string): string {
  return DateTime.fromJSDate(instant, { zone: timezone }).toISODate()!
}

/** The UTC instants that bound a local calendar day (start inclusive, end exclusive) — used to load busy periods. */
export function dayBounds(date: string, timezone: string): { start: Date; end: Date } {
  const d = DateTime.fromISO(date, { zone: timezone })
  return { start: d.startOf('day').toJSDate(), end: d.plus({ days: 1 }).startOf('day').toJSDate() }
}
