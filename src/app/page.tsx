import Link from 'next/link'
import { query } from '@/lib/db'

export const dynamic = 'force-dynamic'

export default async function Home() {
  const demos = (await query("SELECT slug, name, timezone FROM businesses WHERE slug LIKE 'demo-%' ORDER BY name")).rows as { slug: string; name: string; timezone: string }[]
  return (
    <main className="wrap">
      <div className="topbar">
        <span className="brand">Reserv<span>as</span></span>
        <nav className="nav" aria-label="Cuenta">
          <Link href="/login">Entrar</Link>
          <Link href="/register">Crear mi negocio</Link>
        </nav>
      </div>
      <section className="hero">
        <h1>Citas online sin dobles reservas</h1>
        <p>Cada negocio tiene su propia página de reservas, sus servicios, sus horarios y sus recursos (personas, pistas, salas). Un cliente reserva en 20 segundos, sin cuenta.</p>
      </section>
      {demos.length > 0 && (
        <section aria-labelledby="demos">
          <h2 id="demos">Prueba una demo</h2>
          <div className="grid">
            {demos.map((d) => (
              <Link key={d.slug} href={`/b/${d.slug}`} className="card" style={{ textDecoration: 'none', color: 'inherit' }}>
                <h3>{d.name}</h3>
                <p className="muted small">Reservar como cliente · {d.timezone}</p>
              </Link>
            ))}
          </div>
          <p className="muted small">Para ver el panel del propietario entra con <code>demo-alba@demo.dev</code> / <code>demo-password</code> (o crea tu propio negocio).</p>
        </section>
      )}
    </main>
  )
}
