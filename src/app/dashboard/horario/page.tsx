import { addResourceAction, saveHoursAction, toggleResourceAction } from '../../actions'
import { Notice } from '@/components/Notice'
import { getOpeningHours, listResources } from '@/lib/business'
import { requireOwner } from '@/lib/session'

const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']

export default async function HoursPage({ searchParams }: { searchParams: Promise<{ ok?: string; e?: string }> }) {
  const { business } = await requireOwner()
  const { ok, e } = await searchParams
  const [hours, resources] = await Promise.all([getOpeningHours(business.id), listResources(business.id)])
  const at = (weekday: number, i: number) => hours.filter((h) => h.weekday === weekday)[i]
  return (
    <>
      <h1>Horario y recursos</h1>
      <Notice ok={ok} e={e} />
      <form action={saveHoursAction} className="card">
        <h2>Horario semanal</h2>
        <p className="muted small">Horas locales de {business.timezone}. Deja vacío un día para que esté cerrado; usa el segundo tramo para partir la jornada (p. ej. 09:00–14:00 y 16:00–20:00).</p>
        <div className="table-scroll">
          <table className="hours">
            <thead><tr><th>Día</th><th>Tramo 1</th><th>Tramo 2</th></tr></thead>
            <tbody>
              {DAYS.map((name, idx) => {
                const wd = idx + 1
                return (
                  <tr key={wd}>
                    <th scope="row" style={{ textTransform: 'none', fontSize: '1rem', color: 'inherit' }}>{name}</th>
                    {[0, 1].map((i) => (
                      <td key={i}>
                        <input type="time" name={`h_${wd}_${i}_opens`} defaultValue={at(wd, i)?.opens ?? ''} aria-label={`${name}, tramo ${i + 1}, apertura`} style={{ width: 120 }} />{' – '}
                        <input type="time" name={`h_${wd}_${i}_closes`} defaultValue={at(wd, i)?.closes ?? ''} aria-label={`${name}, tramo ${i + 1}, cierre`} style={{ width: 120 }} />
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p><button type="submit">Guardar horario</button></p>
      </form>

      <div className="card">
        <h2>Recursos</h2>
        <p className="muted small">Un recurso es lo que atiende a un cliente a la vez: una persona, una pista, una sala. Con varios recursos, varios clientes pueden reservar la misma hora.</p>
        <ul>
          {resources.map((r) => (
            <li key={r.id} style={{ marginBottom: 8, opacity: r.active ? 1 : 0.55 }}>
              {r.name}{' '}
              <form action={toggleResourceAction} style={{ display: 'inline' }}>
                <input type="hidden" name="id" value={r.id} /><input type="hidden" name="active" value={String(!r.active)} />
                <button type="submit" className="secondary">{r.active ? 'Desactivar' : 'Activar'}</button>
              </form>
            </li>
          ))}
        </ul>
        <form action={addResourceAction} className="row">
          <div><label htmlFor="rname">Nuevo recurso</label><input id="rname" name="name" maxLength={80} required /></div>
          <div style={{ flex: '0 0 auto' }}><button type="submit">Añadir</button></div>
        </form>
      </div>
    </>
  )
}
