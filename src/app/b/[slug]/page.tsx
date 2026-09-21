import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { DateTime } from 'luxon'
import { BookingWidget } from '@/components/BookingWidget'
import { findBusiness, listServices } from '@/lib/booking'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const b = await findBusiness((await params).slug)
  return { title: b ? `Reservar en ${b.name}` : 'No encontrado' }
}

const euros = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })

export default async function BusinessPage({ params }: { params: Promise<{ slug: string }> }) {
  const business = await findBusiness((await params).slug)
  if (!business) notFound()
  const services = await listServices(business.id)
  const today = DateTime.now().setZone(business.timezone)
  return (
    <main className="wrap">
      <div className="topbar"><Link className="brand" href="/">Reserv<span>as</span></Link></div>
      <h1>{business.name}</h1>
      {services.length === 0 ? (
        <p className="muted">Este negocio aún no tiene servicios reservables.</p>
      ) : (
        <BookingWidget
          slug={business.slug}
          timezone={business.timezone}
          minDate={today.toISODate()!}
          maxDate={today.plus({ days: business.max_advance_days }).toISODate()!}
          services={services.map((s) => ({ id: s.id, name: s.name, durationMin: s.duration_min, price: s.price_cents ? euros.format(s.price_cents / 100) : null }))}
        />
      )}
    </main>
  )
}
