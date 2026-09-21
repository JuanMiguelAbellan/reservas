import Link from 'next/link'
import { notFound } from 'next/navigation'
import { cancelByTokenAction } from '../../actions'
import { bookingByToken, formatLocal } from '@/lib/booking'

export const dynamic = 'force-dynamic'
// The token in this URL is a secret capability: keep it out of Referer headers and search indexes.
export const metadata = { title: 'Tu reserva', robots: { index: false, follow: false }, referrer: 'no-referrer' as const }

const RESULTS: Record<string, string> = {
  cancelled: 'Tu reserva ha sido cancelada. Te hemos enviado un email.',
  already_cancelled: 'Esta reserva ya estaba cancelada.',
  past: 'Esta reserva ya ha empezado y no se puede cancelar.',
  not_found: 'No encontramos esa reserva.',
}

export default async function BookingPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ r?: string; nueva?: string }> }) {
  const { token } = await params
  const { r, nueva } = await searchParams
  const booking = await bookingByToken(token)
  if (!booking) notFound()
  const cancellable = booking.status === 'confirmed' && booking.startsAt.getTime() > Date.now()
  return (
    <main className="wrap narrow">
      <h1>{booking.status === 'cancelled' ? 'Reserva cancelada' : nueva ? '¡Reserva confirmada!' : 'Tu reserva'}</h1>
      {nueva && booking.status === 'confirmed' && <p className="notice ok" role="status">Te hemos enviado la confirmación por email.</p>}
      {r && Object.hasOwn(RESULTS, r) && <p className="notice ok" role="status">{RESULTS[r]}</p>}
      <div className="card">
        <p><strong>{booking.serviceName}</strong> en {booking.businessName}</p>
        <p>{formatLocal(booking.startsAt, booking.timezone)} <span className="muted small">(hora de {booking.timezone})</span></p>
        <p className="muted">A nombre de {booking.customerName} · {booking.resourceName}</p>
        <p><span className={`pill ${booking.status === 'cancelled' ? 'cancelled' : 'ok'}`}>{booking.status === 'cancelled' ? 'Cancelada' : 'Confirmada'}</span></p>
        {cancellable && (
          <form action={cancelByTokenAction}>
            <input type="hidden" name="token" value={token} />
            <button type="submit" className="danger">Cancelar reserva</button>
          </form>
        )}
      </div>
      <p><Link href={`/b/${booking.businessSlug}`}>Hacer otra reserva</Link></p>
    </main>
  )
}
