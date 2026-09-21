import { expect, type Page } from '@playwright/test'

export const rnd = () => Math.random().toString(36).slice(2, 8)

/** YYYY-MM-DD, `days` from now (UTC is fine: the demo businesses open every day or the tests pick open days). */
export function isoDate(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}

export async function login(page: Page, email: string, password = 'demo-password') {
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Contraseña').fill(password)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page).toHaveURL(/\/dashboard/)
}

/** Choose service and day on the public page. If the business is closed that day, moves on to the next open one
 *  (so tests do not depend on which weekday they run). Returns the date whose slots are on screen. */
export async function pickService(page: Page, slug: string, serviceName: RegExp | string, fromDate: string): Promise<string> {
  await page.goto(`/b/${slug}`)
  await page.getByRole('button', { name: serviceName }).click()
  const [y, m, d] = fromDate.split('-').map(Number) as [number, number, number]
  for (let i = 0; i < 10; i++) {
    const date = new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10)
    await page.getByLabel('Día', { exact: true }).fill(date)
    const slots = page.getByRole('group', { name: 'Horas disponibles' })
    const closed = page.getByText('No hay huecos este día')
    await expect(slots.or(closed)).toBeVisible()
    if (await slots.isVisible()) return date
  }
  throw new Error(`no open day found for ${slug} within 10 days of ${fromDate}`)
}
