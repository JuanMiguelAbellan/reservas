import Link from 'next/link'
import { registerAction } from '../actions'
import { Notice } from '@/components/Notice'

export const metadata = { title: 'Crear mi negocio' }

const ZONES = ['Europe/Madrid', 'Atlantic/Canary', 'Europe/London', 'Europe/Paris', 'Europe/Lisbon', 'America/Mexico_City', 'America/Bogota', 'America/Argentina/Buenos_Aires', 'America/New_York']

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { e } = await searchParams
  return (
    <main className="wrap narrow">
      <h1>Crear mi negocio</h1>
      <Notice e={e} />
      <form action={registerAction} className="card">
        <label htmlFor="businessName">Nombre del negocio</label>
        <input id="businessName" name="businessName" maxLength={80} required />
        <label htmlFor="slug">Dirección de tu página</label>
        <input id="slug" name="slug" pattern="[a-z0-9]+(-[a-z0-9]+)*" minLength={3} maxLength={40} placeholder="mi-peluqueria" required aria-describedby="slug-help" />
        <p id="slug-help" className="muted small">Tus clientes reservarán en /b/<strong>tu-direccion</strong>. Minúsculas, números y guiones.</p>
        <label htmlFor="timezone">Zona horaria del negocio</label>
        <select id="timezone" name="timezone" defaultValue="Europe/Madrid">
          {ZONES.map((z) => <option key={z}>{z}</option>)}
        </select>
        <label htmlFor="email">Tu email</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        <label htmlFor="password">Contraseña (mínimo 8 caracteres)</label>
        <input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
        <p><button type="submit">Crear negocio</button></p>
      </form>
      <p className="muted">¿Ya tienes cuenta? <Link href="/login">Entrar</Link></p>
    </main>
  )
}
