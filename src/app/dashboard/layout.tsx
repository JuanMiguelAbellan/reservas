import Link from 'next/link'
import { logoutAction } from '../actions'
import { DashboardNav } from '@/components/DashboardNav'
import { requireOwner } from '@/lib/session'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Panel', robots: { index: false } }

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { business } = await requireOwner()
  return (
    <div className="wrap">
      <div className="topbar">
        <span>
          <Link className="brand" href="/dashboard">Reserv<span>as</span></Link>{' '}
          <span className="muted">· {business.name}</span>
        </span>
        <span className="actions">
          <Link href={`/b/${business.slug}`} target="_blank">Ver mi página pública ↗</Link>
          <form action={logoutAction}><button type="submit" className="secondary">Salir</button></form>
        </span>
      </div>
      <DashboardNav />
      <div style={{ height: 18 }} />
      {children}
    </div>
  )
}
