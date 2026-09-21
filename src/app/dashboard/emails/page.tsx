import { DateTime } from 'luxon'
import { listEmails } from '@/lib/business'
import { requireOwner } from '@/lib/session'

const KIND: Record<string, string> = { confirmation: 'Confirmación', cancellation: 'Cancelación', reminder: 'Recordatorio' }

export default async function EmailsPage() {
  const { business } = await requireOwner()
  const emails = await listEmails(business.id)
  return (
    <>
      <h1>Emails enviados</h1>
      <p className="muted">Todo mensaje que el sistema genera queda registrado aquí. Con <code>BREVO_API_KEY</code> configurada se entrega de verdad; sin ella, este registro hace de bandeja de salida para la demo.</p>
      {emails.length === 0 && <div className="card"><p className="muted">Todavía no se ha generado ningún email.</p></div>}
      {emails.map((m) => (
        <article key={m.id} className="card">
          <p style={{ margin: 0 }}><span className="pill">{KIND[m.kind] ?? m.kind}</span> <span className="pill">{m.delivery === 'stored' ? 'guardado' : m.delivery}</span> <span className="muted small">{DateTime.fromJSDate(m.created_at, { zone: business.timezone }).setLocale('es').toFormat('d LLL HH:mm')}</span></p>
          <h3 style={{ margin: '8px 0 0' }}>{m.subject}</h3>
          <p className="muted small" style={{ margin: 0 }}>Para: {m.to_email}</p>
          <pre className="mail">{m.body}</pre>
        </article>
      ))}
    </>
  )
}
