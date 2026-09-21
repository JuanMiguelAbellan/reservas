import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { queueReminders } from '@/lib/booking'
import { deliverPending } from '@/lib/mail'

export const dynamic = 'force-dynamic'

function authorised(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret || secret.length < 16) return false // refuse to run with a missing or trivially short secret
  const given = Buffer.from(request.headers.get('authorization') ?? '')
  const expected = Buffer.from(`Bearer ${secret}`)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** Call periodically (e.g. every 15 minutes) with `Authorization: Bearer $CRON_SECRET`. Idempotent. */
export async function GET(request: Request) {
  if (!authorised(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const queued = await queueReminders()
  const delivery = await deliverPending()
  return NextResponse.json({ queued, ...delivery })
}
