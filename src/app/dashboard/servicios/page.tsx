import { addServiceAction, toggleServiceAction } from '../../actions'
import { Notice } from '@/components/Notice'
import { listAllServices } from '@/lib/business'
import { requireOwner } from '@/lib/session'

const euros = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })

export default async function ServicesPage({ searchParams }: { searchParams: Promise<{ ok?: string; e?: string }> }) {
  const { business } = await requireOwner()
  const { ok, e } = await searchParams
  const services = await listAllServices(business.id)
  return (
    <>
      <h1>Servicios</h1>
      <Notice ok={ok} e={e} />
      <div className="card table-scroll">
        <table>
          <thead><tr><th>Servicio</th><th>Duración</th><th>Margen posterior</th><th>Precio</th><th><span className="sr-only">Acciones</span></th></tr></thead>
          <tbody>
            {services.map((s) => (
              <tr key={s.id} style={{ opacity: s.active ? 1 : 0.55 }}>
                <td>{s.name}</td><td>{s.duration_min} min</td><td>{s.buffer_min} min</td><td>{s.price_cents ? euros.format(s.price_cents / 100) : '—'}</td>
                <td>
                  <form action={toggleServiceAction}>
                    <input type="hidden" name="id" value={s.id} />
                    <input type="hidden" name="active" value={String(!s.active)} />
                    <button type="submit" className="secondary">{s.active ? 'Desactivar' : 'Activar'}</button>
                  </form>
                </td>
              </tr>
            ))}
            {services.length === 0 && <tr><td colSpan={5} className="muted">Aún no hay servicios: añade el primero abajo.</td></tr>}
          </tbody>
        </table>
      </div>
      <form action={addServiceAction} className="card">
        <h2>Añadir servicio</h2>
        <div className="row">
          <div><label htmlFor="name">Nombre</label><input id="name" name="name" maxLength={80} required /></div>
          <div><label htmlFor="durationMin">Duración (min)</label><input id="durationMin" name="durationMin" type="number" min={5} max={480} step={5} defaultValue={30} required /></div>
          <div><label htmlFor="bufferMin">Margen posterior (min)</label><input id="bufferMin" name="bufferMin" type="number" min={0} max={120} step={5} defaultValue={0} /></div>
          <div><label htmlFor="price">Precio (€)</label><input id="price" name="price" type="number" min={0} step="0.5" defaultValue={0} /></div>
        </div>
        <p className="muted small">El margen posterior es tiempo en que el recurso queda ocupado tras el servicio (limpieza, desplazamiento): ningún cliente puede reservar dentro de él.</p>
        <p><button type="submit">Añadir</button></p>
      </form>
    </>
  )
}
