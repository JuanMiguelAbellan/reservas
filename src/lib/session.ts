import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { SESSION_DAYS, userForSession, type SessionUser } from './auth'
import { businessOfOwner } from './business'
import type { Business } from './booking'

export const SESSION_COOKIE = 'session'

export async function setSessionCookie(token: string, expires: Date) {
  ;(await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true, // not readable from JavaScript: an XSS bug cannot steal the session
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires,
    maxAge: SESSION_DAYS * 86_400,
  })
}

export async function clearSessionCookie() {
  ;(await cookies()).delete(SESSION_COOKIE)
}

export async function sessionToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value
}

export async function currentUser(): Promise<SessionUser | null> {
  return userForSession(await sessionToken())
}

/** For every page and action of the dashboard. The business comes from the session — never from the URL or a form —
 *  so there is no id an attacker could change to reach someone else's data. */
export async function requireOwner(): Promise<{ user: SessionUser; business: Business }> {
  const user = await currentUser()
  if (!user) redirect('/login')
  const business = await businessOfOwner(user.id)
  if (!business) redirect('/login')
  return { user, business }
}
