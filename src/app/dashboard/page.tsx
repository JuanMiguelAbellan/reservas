import { DateTime } from 'luxon'
import { cancelBookingAction } from '../actions'
import { Notice } from '@/components/Notice'
import { listUpcomingBookings } from '@/lib/business'
import { requireOwner } from '@/lib/session'

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ ok?: string; e?: string }> }) {
  const { business } = await requireOwner()
  const { ok, e } = await searchParams
  const rows = await listUpcomingBookings(business.id)
  const byDay = new Map<string, typeof rows>()
  for (const r of rows) {
    const day = DateTime.fromJSDate(r.starts_at, { zone: business.timezone }).setLocale('es').toFormat("cccc d 'de' LLLL").replace(/^./, (c) => c.toUpperCase())
    byDay.set(day, [...(byDay.get(day) ?? []), r])
  }
  const fmt = (d: Date) => DateTime.fromJSDate(d, { zone: business.timezone }).toFormat('HH:mm')
  return (
    <>
      <h1>Próximas reservas</h1>
      <Notice ok={ok} e={e} />
      <p className="muted small">Horas en zona horaria de {business.timezone}. Página pública: <code>/b/{business.slug}</code></p>
      {rows.length === 0 && <div className="card"><p className="muted">Todavía no hay reservas. Comparte tu página pública para recibir la primera.</p></div>}
      {[...byDay].map(([day, items]) => (
        <section key={day} className="card" aria-label={day}>
          <h2>{day}</h2>
          <div className="table-scroll">
            <table className="stack">
              <thead><tr><th>Hora</th><th>Cliente</th><th>Servicio</th><th>Recurso</th><th>Estado</th><th><span className="sr-only">Acciones</span></th></tr></thead>
              <tbody>
                {items.map((r) => (
                  <tr key={r.id}>
                    <td data-label="Hora">{fmt(r.starts_at)}–{fmt(r.ends_at)}</td>
                    <td data-label="Cliente">{r.customer_name}<br /><span className="muted small">{r.customer_email}</span></td>
                    <td data-label="Servicio">{r.service_name}</td>
                    <td data-label="Recurso">{r.resource_name}</td>
                    <td data-label="Estado"><span className={`pill ${r.status === 'cancelled' ? 'cancelled' : 'ok'}`}>{r.status === 'cancelled' ? 'Cancelada' : 'Confirmada'}</span></td>
                    <td>
                      {r.status === 'confirmed' && r.starts_at > new Date() && (
                        <form action={cancelBookingAction}>
                          <input type="hidden" name="bookingId" value={r.id} />
                          <button type="submit" className="danger">Cancelar</button>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </>
  )
}
