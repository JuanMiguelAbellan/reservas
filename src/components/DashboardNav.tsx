'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

const LINKS = [
  ['/dashboard', 'Reservas'],
  ['/dashboard/servicios', 'Servicios'],
  ['/dashboard/horario', 'Horario y recursos'],
  ['/dashboard/ausencias', 'Ausencias'],
  ['/dashboard/emails', 'Emails'],
] as const

export function DashboardNav() {
  const path = usePathname()
  return (
    <nav className="nav" aria-label="Panel">
      {LINKS.map(([href, label]) => (
        <Link key={href} href={href} aria-current={path === href ? 'page' : undefined}>{label}</Link>
      ))}
    </nav>
  )
}
