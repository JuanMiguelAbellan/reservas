// Demo data: three businesses with different schedules, resource counts and time zones, plus some upcoming bookings.
// Idempotent: a business whose slug already exists is skipped. Owners log in with <email> / demo-password.
import { availableSlots, createBooking, findBusiness, listServices } from '../src/lib/booking'
import { addService, registerOwner, setOpeningHours, addResource, type DayHours } from '../src/lib/business'
import { pool, query } from '../src/lib/db'

const week = (days: number[], intervals: [string, string][]): DayHours[] =>
  [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, intervals: days.includes(weekday) ? intervals.map(([opens, closes]) => ({ opens, closes })) : [] }))

const DEMOS = [
  {
    email: 'demo-alba@demo.dev', name: 'Peluquería Alba', slug: 'demo-peluqueria-alba', timezone: 'Europe/Madrid',
    extraResources: ['Marta'], firstResource: 'Alba',
    services: [{ name: 'Corte', durationMin: 30, bufferMin: 0, price: 18 }, { name: 'Tinte', durationMin: 90, bufferMin: 15, price: 35 }, { name: 'Peinado', durationMin: 45, bufferMin: 0, price: 25 }],
    hours: week([2, 3, 4, 5, 6], [['10:00', '14:00'], ['16:00', '20:00']]),
  },
  {
    email: 'demo-padel@demo.dev', name: 'Pádel Norte', slug: 'demo-padel-norte', timezone: 'Europe/Madrid',
    extraResources: ['Pista 2', 'Pista 3'], firstResource: 'Pista 1',
    services: [{ name: 'Partido (90 min)', durationMin: 90, bufferMin: 10, price: 24 }, { name: 'Clase particular', durationMin: 60, bufferMin: 0, price: 30 }],
    hours: week([1, 2, 3, 4, 5, 6, 7], [['09:00', '23:00']]),
  },
  {
    email: 'demo-fisio@demo.dev', name: 'Fisio Sol (Canarias)', slug: 'demo-fisio-sol', timezone: 'Atlantic/Canary',
    extraResources: [], firstResource: 'Consulta',
    services: [{ name: 'Sesión de fisioterapia', durationMin: 45, bufferMin: 15, price: 40 }],
    hours: week([1, 2, 3, 4, 5], [['08:00', '15:00'], ['16:00', '19:00']]),
  },
]

const NAMES = ['Lucía', 'Pablo', 'Carmen', 'Diego', 'Elena', 'Javier', 'Sofía', 'Andrés']
const WANTED_UPCOMING = 4

for (const d of DEMOS) {
  let business = await findBusiness(d.slug)
  if (!business) {
    const { businessId } = await registerOwner({ email: d.email, password: 'demo-password', businessName: d.name, slug: d.slug, timezone: d.timezone })
    await query("UPDATE resources SET name = $2 WHERE business_id = $1 AND name = 'Principal'", [businessId, d.firstResource])
    for (const r of d.extraResources) await addResource(businessId, r)
    for (const s of d.services) await addService(businessId, s)
    await setOpeningHours(businessId, d.hours)
    business = (await findBusiness(d.slug))!
    console.log(`created ${d.slug}`)
  }
  // The demo runs for weeks: every start tops up upcoming bookings so the dashboard never looks abandoned.
  const upcoming = (await query("SELECT count(*)::int AS n FROM bookings WHERE business_id = $1 AND status = 'confirmed' AND starts_at > now()", [business.id])).rows[0].n as number
  if (upcoming >= WANTED_UPCOMING) {
    console.log(`${d.slug}: ${upcoming} upcoming bookings, nothing to add`)
    continue
  }
  const services = await listServices(business.id)
  const names = NAMES
  let n = 0
  for (let day = 1; day <= 6 && n < WANTED_UPCOMING - upcoming; day++) {
    const date = new Date(Date.now() + day * 86_400_000).toISOString().slice(0, 10)
    const service = services[n % services.length]!
    const slots = await availableSlots(business, service, date)
    const pick = slots[Math.floor(slots.length / 3)]
    if (!pick) continue
    await createBooking({ businessSlug: d.slug, serviceId: service.id, startsAt: pick.start, name: names[n]!, email: `${names[n]!.toLowerCase()}@example.com` })
    n++
  }
  console.log(`${d.slug}: added ${n} bookings`)
}
await pool().end()
