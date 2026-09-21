import { message } from '@/lib/messages'

/** Shows feedback from ?ok= / ?e= codes (only known codes render). */
export function Notice({ ok, e }: { ok?: string | string[]; e?: string | string[] }) {
  const good = message(ok)
  const bad = message(e)
  if (!good && !bad) return null
  return (
    <p className={`notice ${bad ? 'err' : 'ok'}`} role={bad ? 'alert' : 'status'}>
      {bad ?? good}
    </p>
  )
}
