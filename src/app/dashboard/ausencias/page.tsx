import { DateTime } from 'luxon'
import { addTimeOffAction, deleteTimeOffAction } from '../../actions'
import { Notice } from '@/components/Notice'
import { listResources, listTimeOff } from '@/lib/business'
import { requireOwner } from '@/lib/session'

export default async function TimeOffPage({ searchParams }: { searchParams: Promise<{ ok?: string; e?: string }> }) {
  const { business } = await requireOwner()
  const { ok, e } = await searchParams
  const [items, resources] = await Promise.all([listTimeOff(business.id), listResources(business.id)])
  const fmt = (d: Date) => DateTime.fromJSDate(d, { zone: business.timezone }).setLocale('es').toFormat('d LLL yyyy HH:mm')
  return (
    <>
      <h1>Ausencias y cierres</h1>
      <Notice ok={ok} e={e} />
      <div className="card table-scroll">
        <table>
          <thead><tr><th>Quién</th><th>Desde</th><th>Hasta</th><th>Motivo</th><th><span className="sr-only">Acciones</span></th></tr></thead>
          <tbody>
            {items.map((t) => (
              <tr key={t.id}>
                <td>{t.resource_name ?? 'Todo el negocio'}</td><td>{fmt(t.starts_at)}</td><td>{fmt(t.ends_at)}</td><td>{t.reason || '—'}</td>
                <td><form action={deleteTimeOffAction}><input type="hidden" name="id" value={t.id} /><button type="submit" className="secondary">Quitar</button></form></td>
              </tr>
            ))}
            {items.length === 0 && <tr><td colSpan={5} className="muted">No hay ausencias programadas.</td></tr>}
          </tbody>
        </table>
      </div>
      <form action={addTimeOffAction} className="card">
        <h2>Añadir ausencia</h2>
        <div className="row">
          <div><label htmlFor="resourceId">Quién</label>
            <select id="resourceId" name="resourceId" defaultValue="">
              <option value="">Todo el negocio (cierre)</option>
              {resources.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select></div>
          <div><label htmlFor="startsAt">Desde</label><input id="startsAt" name="startsAt" type="datetime-local" required /></div>
          <div><label htmlFor="endsAt">Hasta</label><input id="endsAt" name="endsAt" type="datetime-local" required /></div>
          <div><label htmlFor="reason">Motivo</label><input id="reason" name="reason" maxLength={200} /></div>
        </div>
        <p className="muted small">Horas locales de {business.timezone}. Las reservas ya confirmadas en ese periodo no se cancelan solas: te avisamos si hay alguna.</p>
        <p><button type="submit">Añadir</button></p>
      </form>
    </>
  )
}
