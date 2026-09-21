import Link from 'next/link'

export default function NotFound() {
  return (
    <main className="wrap narrow">
      <h1>Negocio no encontrado</h1>
      <p className="muted">Comprueba la dirección o <Link href="/">vuelve al inicio</Link>.</p>
    </main>
  )
}
