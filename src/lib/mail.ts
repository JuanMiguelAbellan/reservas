import type pg from 'pg'
import { query } from './db'

export type EmailKind = 'confirmation' | 'cancellation' | 'reminder'

export interface Email {
  businessId: string | null
  to: string
  subject: string
  body: string
  kind: EmailKind
}

type Executor = Pick<pg.Pool | pg.PoolClient, 'query'>

/** Store the email in the outbox. Called inside the same transaction as the change that caused it, so a booking
 *  and its confirmation exist together or not at all. Actual delivery happens afterwards, best-effort. */
export async function enqueueEmail(db: Executor, e: Email): Promise<string> {
  const r = await db.query('INSERT INTO emails (business_id, to_email, subject, body, kind) VALUES ($1,$2,$3,$4,$5) RETURNING id', [
    e.businessId, e.to, e.subject, e.body, e.kind,
  ])
  return r.rows[0].id
}

/** Deliver stored emails through Brevo when configured. Without an API key nothing is sent — the outbox is the demo. */
export async function deliverPending(limit = 20): Promise<{ sent: number; failed: number }> {
  const key = process.env.BREVO_API_KEY
  const from = process.env.MAIL_FROM
  if (!key || !from) return { sent: 0, failed: 0 }
  // FOR UPDATE SKIP LOCKED + immediate status change: two concurrent workers never send the same email twice.
  const claimed = await query(
    `UPDATE emails SET delivery = 'sending' WHERE id IN (
       SELECT id FROM emails WHERE delivery = 'stored' ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED
     ) RETURNING id, to_email, subject, body`,
    [limit],
  )
  let sent = 0
  let failed = 0
  for (const row of claimed.rows) {
    try {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': key, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: { email: from }, to: [{ email: row.to_email }], subject: row.subject, textContent: row.body }),
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) throw new Error(`Brevo ${res.status}`)
      await query("UPDATE emails SET delivery = 'sent' WHERE id = $1", [row.id])
      sent++
    } catch {
      await query("UPDATE emails SET delivery = 'failed' WHERE id = $1", [row.id])
      failed++
    }
  }
  return { sent, failed }
}
