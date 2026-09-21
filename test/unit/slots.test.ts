import { DateTime } from 'luxon'
import { describe, expect, it } from 'vitest'
import { computeSlots, dayBounds, isValidTimezone, localDate, type SlotQuery } from '../../src/lib/slots'

const MADRID = 'Europe/Madrid'
const NINE_TO_SIX = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, opens: '09:00', closes: '18:00' }))

function query(over: Partial<SlotQuery> = {}): SlotQuery {
  return {
    timezone: MADRID,
    date: '2026-06-10', // a Wednesday
    openingHours: NINE_TO_SIX,
    service: { durationMin: 60, bufferMin: 0 },
    resourceIds: ['r1'],
    busy: [],
    now: new Date('2026-06-01T08:00:00Z'),
    minNoticeMinutes: 0,
    maxAdvanceDays: 60,
    stepMin: 60,
    ...over,
  }
}
const starts = (q: SlotQuery) => computeSlots(q).map((s) => s.start)

describe('basic availability', () => {
  it('returns hourly slots inside opening hours, as UTC instants of the local wall-clock time', () => {
    const s = starts(query())
    expect(s).toHaveLength(9)
    expect(s[0]).toBe('2026-06-10T07:00:00.000Z') // 09:00 CEST (UTC+2)
    expect(s.at(-1)).toBe('2026-06-10T15:00:00.000Z') // 17:00 local, ends exactly at closing
  })

  it('has no slots on a closed weekday', () => {
    expect(computeSlots(query({ date: '2026-06-13' }))).toEqual([]) // Saturday
  })

  it('a service must finish by closing time', () => {
    const s = starts(query({ service: { durationMin: 90, bufferMin: 0 }, stepMin: 30 }))
    expect(s.at(-1)).toBe('2026-06-10T14:30:00.000Z') // 16:30 local + 90 min = 18:00
  })

  it('supports split shifts (lunch break)', () => {
    const hours = [{ weekday: 3, opens: '09:00', closes: '13:00' }, { weekday: 3, opens: '16:00', closes: '20:00' }]
    const s = starts(query({ openingHours: hours }))
    expect(s).toHaveLength(8)
    expect(s).not.toContain('2026-06-10T11:00:00.000Z') // 13:00 local: closed for lunch
  })

  it('overlapping opening intervals do not duplicate slots', () => {
    const hours = [{ weekday: 3, opens: '09:00', closes: '12:00' }, { weekday: 3, opens: '10:00', closes: '13:00' }]
    const s = starts(query({ openingHours: hours }))
    expect(new Set(s).size).toBe(s.length)
  })
})

describe('busy periods and resources', () => {
  const at = (h: number, m = 0) => new Date(Date.UTC(2026, 5, 10, h - 2, m)) // local time in June (CEST)

  it('a booked slot disappears when the only resource is busy', () => {
    const s = starts(query({ busy: [{ resourceId: 'r1', start: at(10), end: at(11) }] }))
    expect(s).not.toContain(at(10).toISOString())
    expect(s).toContain(at(9).toISOString())
    expect(s).toContain(at(11).toISOString()) // back-to-back is fine: ranges are half-open
  })

  it('the slot stays available while another resource is free, and lists only the free one', () => {
    const slots = computeSlots(query({ resourceIds: ['r1', 'r2'], busy: [{ resourceId: 'r1', start: at(10), end: at(11) }] }))
    expect(slots.find((s) => s.start === at(10).toISOString())?.resourceIds).toEqual(['r2'])
    expect(slots.find((s) => s.start === at(9).toISOString())?.resourceIds).toEqual(['r1', 'r2'])
  })

  it('a business-wide closure (resourceId null) blocks every resource', () => {
    const s = starts(query({ resourceIds: ['r1', 'r2'], busy: [{ resourceId: null, start: at(9), end: at(12) }] }))
    expect(s[0]).toBe(at(12).toISOString())
  })

  it('the buffer after a service blocks the next slot, and the buffer of the NEW service must fit too', () => {
    const busy = [{ resourceId: 'r1', start: at(9), end: at(10, 15) }] // 60 min booking + 15 min cleaning
    expect(starts(query({ busy, stepMin: 15 }))[0]).toBe(at(10, 15).toISOString())
    // a new 60-min service with a 30-min buffer cannot start at 08:30-type times that would run into a later booking
    const later = [{ resourceId: 'r1', start: at(11), end: at(12) }]
    const s = starts(query({ busy: later, service: { durationMin: 60, bufferMin: 30 }, stepMin: 30 }))
    expect(s).not.toContain(at(10).toISOString()) // 10:00-11:00 + 30 buffer would overlap the 11:00 booking
    expect(s).toContain(at(9, 30).toISOString())
  })
})

describe('notice and advance limits', () => {
  it('enforces minimum notice', () => {
    const now = new Date('2026-06-10T07:30:00Z') // 09:30 local
    // earliest allowed start = 11:30 local; with hourly slots the first one at or after that is 12:00 local (10:00Z)
    expect(starts(query({ now, minNoticeMinutes: 120 }))[0]).toBe('2026-06-10T10:00:00.000Z')
    expect(starts(query({ now, minNoticeMinutes: 0 }))[0]).toBe('2026-06-10T08:00:00.000Z') // 10:00 local: 09:00 is already past
  })

  it('does not offer the past or days beyond the advance limit', () => {
    expect(computeSlots(query({ date: '2026-05-31' }))).toEqual([])
    expect(computeSlots(query({ date: '2026-08-05', maxAdvanceDays: 60 }))).toEqual([]) // 65 days ahead
    expect(computeSlots(query({ date: '2026-07-31', maxAdvanceDays: 60 })).length).toBeGreaterThan(0) // exactly 60
  })
})

describe('daylight-saving time', () => {
  // Europe/Madrid: clocks go forward 02:00 -> 03:00 on 2026-03-29 and back 03:00 -> 02:00 on 2026-10-25.
  const overnight = (weekday: number) => [{ weekday, opens: '00:00', closes: '06:00' }]

  it('spring forward: a 00:00-06:00 day has 5 real hours, and no slot lands in the skipped 02:xx hour', () => {
    const s = starts(query({ date: '2026-03-29', openingHours: overnight(7), now: new Date('2026-03-01T00:00:00Z') }))
    expect(s).toEqual([
      '2026-03-28T23:00:00.000Z', // 00:00 CET
      '2026-03-29T00:00:00.000Z', // 01:00 CET
      '2026-03-29T01:00:00.000Z', // 03:00 CEST (02:00 never happened)
      '2026-03-29T02:00:00.000Z', // 04:00 CEST
      '2026-03-29T03:00:00.000Z', // 05:00 CEST; the last hour ends at 06:00 CEST
    ])
    const localHours = s.map((x) => DateTime.fromISO(x, { zone: MADRID }).hour)
    expect(localHours).toEqual([0, 1, 3, 4, 5])
  })

  it('fall back: a 00:00-06:00 day has 7 real hours', () => {
    const s = starts(query({ date: '2026-10-25', openingHours: overnight(7), now: new Date('2026-10-01T00:00:00Z') }))
    expect(s).toHaveLength(7)
    expect(new Set(s).size).toBe(7) // the repeated 02:00-03:00 hour yields two distinct instants, not a duplicate
  })

  it('a normal daytime schedule is unaffected on DST days', () => {
    expect(starts(query({ date: '2026-03-29', openingHours: NINE_TO_SIX.map((h) => ({ ...h, weekday: 7 })), now: new Date('2026-03-01T00:00:00Z') }))).toHaveLength(9)
    expect(starts(query({ date: '2026-10-25', openingHours: NINE_TO_SIX.map((h) => ({ ...h, weekday: 7 })), now: new Date('2026-10-01T00:00:00Z') }))).toHaveLength(9)
  })

  it('the same wall-clock time maps to different UTC offsets in winter and summer', () => {
    const winter = starts(query({ date: '2026-01-14', now: new Date('2026-01-01T00:00:00Z') }))[0]
    const summer = starts(query({ date: '2026-07-15', now: new Date('2026-07-01T00:00:00Z') }))[0]
    expect(winter).toBe('2026-01-14T08:00:00.000Z') // 09:00 CET (UTC+1)
    expect(summer).toBe('2026-07-15T07:00:00.000Z') // 09:00 CEST (UTC+2)
  })

  it('works in zones with half-hour offsets and on the other side of the date line', () => {
    const kolkata = starts(query({ timezone: 'Asia/Kolkata', date: '2026-06-10' }))
    expect(kolkata[0]).toBe('2026-06-10T03:30:00.000Z') // 09:00 IST (UTC+5:30)
    const auckland = starts(query({ timezone: 'Pacific/Auckland', date: '2026-06-10' }))
    expect(auckland[0]).toBe('2026-06-09T21:00:00.000Z') // 09:00 NZST (UTC+12) is the previous UTC day
  })
})

describe('helpers', () => {
  it('validates IANA timezones', () => {
    expect(isValidTimezone('Europe/Madrid')).toBe(true)
    expect(isValidTimezone('Mars/Olympus')).toBe(false)
  })

  it('localDate and dayBounds agree, including on a 23-hour day', () => {
    expect(localDate(new Date('2026-06-10T22:30:00Z'), MADRID)).toBe('2026-06-11') // 00:30 local
    const b = dayBounds('2026-03-29', MADRID)
    expect((b.end.getTime() - b.start.getTime()) / 3_600_000).toBe(23)
  })
})
