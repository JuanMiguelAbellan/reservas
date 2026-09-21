import { DateTime } from 'luxon'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { availableSlots, findBusiness, listServices } from '@/lib/booking'
import { dateSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const paramsSchema = z.object({ service: z.uuid(), date: dateSchema })

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const url = new URL(request.url)
  const parsed = paramsSchema.safeParse({ service: url.searchParams.get('service'), date: url.searchParams.get('date') })
  if (!parsed.success || !DateTime.fromISO(parsed.data.date).isValid) return NextResponse.json({ error: 'bad_request' }, { status: 400 })

  const business = await findBusiness(slug)
  if (!business) return NextResponse.json({ error: 'not_found' }, { status: 404 })
  const service = (await listServices(business.id)).find((s) => s.id === parsed.data.service)
  if (!service) return NextResponse.json({ error: 'not_found' }, { status: 404 })

  const slots = await availableSlots(business, service, parsed.data.date)
  return NextResponse.json(
    {
      timezone: business.timezone,
      // The label is computed here, in the business timezone, so the browser never has to guess the right zone.
      slots: slots.map((s) => ({ start: s.start, time: DateTime.fromISO(s.start, { zone: business.timezone }).toFormat('HH:mm') })),
    },
    { headers: { 'cache-control': 'no-store' } },
  )
}
