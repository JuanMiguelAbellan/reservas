'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { createBookingAction } from '@/app/actions'

interface ServiceOption {
  id: string
  name: string
  durationMin: number
  price: string | null
}
interface SlotOption {
  start: string
  time: string
}

export function BookingWidget({ slug, timezone, services, minDate, maxDate }: { slug: string; timezone: string; services: ServiceOption[]; minDate: string; maxDate: string }) {
  const router = useRouter()
  const [serviceId, setServiceId] = useState(services.length === 1 ? services[0]!.id : '')
  const [date, setDate] = useState(minDate)
  const [slots, setSlots] = useState<SlotOption[] | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [start, setStart] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (!serviceId || !date) return
    const ctrl = new AbortController()
    setSlots(null)
    setStart('')
    setLoadError(false)
    fetch(`/api/b/${encodeURIComponent(slug)}/slots?service=${serviceId}&date=${date}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { slots: SlotOption[] }) => setSlots(d.slots))
      .catch((e) => { if (e.name !== 'AbortError') setLoadError(true) })
    return () => ctrl.abort() // a slow response for an old date must never overwrite the current one
  }, [slug, serviceId, date, reload])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    const result = await createBookingAction(slug, { serviceId, startsAt: start, name, email })
    if (result.ok) {
      router.push(`/cancel/${encodeURIComponent(result.token)}?nueva=1`)
      return
    }
    setError(result.error)
    setBusy(false)
    setReload((n) => n + 1) // someone may have taken the slot: show what is free now
  }

  return (
    <form onSubmit={submit} className="steps">
      <section className="card" aria-labelledby="s1">
        <h2 id="s1">Elige un servicio</h2>
        <div className="choices">
          {services.map((s) => (
            <button type="button" key={s.id} className="choice" aria-pressed={serviceId === s.id} onClick={() => setServiceId(s.id)}>
              {s.name}
              <span className="muted small" style={{ display: 'block', fontWeight: 400 }}>{s.durationMin} min{s.price ? ` · ${s.price}` : ''}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="card" aria-labelledby="s2">
        <h2 id="s2">Elige día y hora</h2>
        <label htmlFor="date">Día</label>
        <input id="date" type="date" value={date} min={minDate} max={maxDate} onChange={(e) => e.target.value && setDate(e.target.value)} style={{ maxWidth: 220 }} />
        <p className="muted small">Horas en zona horaria de {timezone}.</p>
        <div aria-live="polite">
          {!serviceId && <p className="muted">Primero elige un servicio.</p>}
          {serviceId && slots === null && !loadError && <p className="muted">Buscando huecos…</p>}
          {loadError && <p className="notice err" role="alert">No se pudieron cargar los huecos. <button type="button" className="secondary" onClick={() => setReload((n) => n + 1)}>Reintentar</button></p>}
          {slots && slots.length === 0 && <p className="muted">No hay huecos este día. Prueba otro.</p>}
          {slots && slots.length > 0 && (
            <div className="slots" role="group" aria-label="Horas disponibles">
              {slots.map((s) => (
                <button type="button" key={s.start} className="slot" aria-pressed={start === s.start} onClick={() => setStart(s.start)}>{s.time}</button>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="card" aria-labelledby="s3">
        <h2 id="s3">Tus datos</h2>
        <label htmlFor="name">Nombre</label>
        <input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="name" required />
        <label htmlFor="email">Email (te enviaremos la confirmación)</label>
        <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} autoComplete="email" required />
        {error && <p className="notice err" role="alert" style={{ marginTop: 14 }}>{error}</p>}
        <p><button type="submit" disabled={!start || !name || !email || busy}>{busy ? 'Reservando…' : 'Confirmar reserva'}</button></p>
      </section>
    </form>
  )
}
