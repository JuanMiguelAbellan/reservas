import Link from 'next/link'
import { loginAction } from '../actions'
import { Notice } from '@/components/Notice'

export const metadata = { title: 'Entrar' }

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { e } = await searchParams
  return (
    <main className="wrap narrow">
      <h1>Entrar</h1>
      <Notice e={e} />
      <form action={loginAction} className="card">
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        <label htmlFor="password">Contraseña</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required />
        <p><button type="submit">Entrar</button></p>
      </form>
      <p className="muted">¿Aún no tienes negocio? <Link href="/register">Créalo gratis</Link>. <Link href="/">Inicio</Link></p>
    </main>
  )
}
