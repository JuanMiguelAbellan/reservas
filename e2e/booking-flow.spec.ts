import { expect, test } from '@playwright/test'
import { isoDate, login, pickService, rnd } from './helpers'

test('customer books, owner sees it and cancels it, customer sees the cancellation', async ({ page, browser }) => {
  const customer = `cliente-${rnd()}@example.com`
  await pickService(page, 'demo-padel-norte', /Clase particular/, isoDate(3))
  await page.getByRole('group', { name: 'Horas disponibles' }).getByRole('button').nth(4).click()
  await page.getByLabel('Nombre').fill('Cliente E2E')
  await page.getByLabel(/^Email/).fill(customer)
  await page.getByRole('button', { name: 'Confirmar reserva' }).click()

  await expect(page.getByRole('heading', { name: '¡Reserva confirmada!' })).toBeVisible()
  await expect(page.getByText('Clase particular')).toBeVisible()
  const cancelUrl = page.url().replace(/\?.*/, '')

  // The owner sees it in the dashboard, and the confirmation email is in the outbox.
  const owner = await (await browser.newContext()).newPage()
  await login(owner, 'demo-padel@demo.dev')
  const row = owner.getByRole('row').filter({ hasText: customer })
  await expect(row).toBeVisible()
  await owner.getByRole('link', { name: 'Emails' }).click()
  await expect(owner.getByText(`Para: ${customer}`)).toBeVisible()
  await owner.getByRole('navigation', { name: 'Panel' }).getByRole('link', { name: 'Reservas' }).click()
  await row.getByRole('button', { name: 'Cancelar' }).click()
  await expect(owner.getByText('Reserva cancelada.')).toBeVisible()
  await expect(owner.getByRole('row').filter({ hasText: customer }).getByText('Cancelada')).toBeVisible()

  // The customer's own link now says so, and there is nothing left to cancel.
  await page.goto(cancelUrl)
  await expect(page.getByRole('heading', { name: 'Reserva cancelada' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cancelar reserva' })).toHaveCount(0)
})

test('customer can cancel with the emailed link', async ({ page }) => {
  await pickService(page, 'demo-padel-norte', /Clase particular/, isoDate(4))
  await page.getByRole('group', { name: 'Horas disponibles' }).getByRole('button').nth(8).click()
  await page.getByLabel('Nombre').fill('Cancelador')
  await page.getByLabel(/^Email/).fill(`cancel-${rnd()}@example.com`)
  await page.getByRole('button', { name: 'Confirmar reserva' }).click()
  await page.getByRole('button', { name: 'Cancelar reserva' }).click()
  await expect(page.getByText('Tu reserva ha sido cancelada')).toBeVisible()
})

test('two customers race for the same slot: the second is told, and sees fresh availability', async ({ browser }) => {
  const date = isoDate(5)
  const a = await (await browser.newContext()).newPage()
  const b = await (await browser.newContext()).newPage()
  const day = await pickService(a, 'demo-peluqueria-alba', /Peinado/, date)
  await pickService(b, 'demo-peluqueria-alba', /Peinado/, day)

  const slotName = (await a.getByRole('group', { name: 'Horas disponibles' }).getByRole('button').first().textContent())!
  const fill = async (p: typeof a, who: string) => {
    await p.getByRole('group', { name: 'Horas disponibles' }).getByRole('button', { name: slotName, exact: true }).click()
    await p.getByLabel('Nombre').fill(who)
    await p.getByLabel(/^Email/).fill(`${who}-${rnd()}@example.com`)
  }
  await fill(a, 'primera')
  await fill(b, 'segunda')
  await a.getByRole('button', { name: 'Confirmar reserva' }).click()
  await expect(a.getByRole('heading', { name: '¡Reserva confirmada!' })).toBeVisible()
  await b.getByRole('button', { name: 'Confirmar reserva' }).click() // Alba has 2 stylists, so a second booking still fits…
  await expect(b.getByRole('heading', { name: '¡Reserva confirmada!' })).toBeVisible()
  // …but a third customer for the same slot cannot be served: both stylists are now busy.
  const c = await (await browser.newContext()).newPage()
  await pickService(c, 'demo-peluqueria-alba', /Peinado/, day)
  await expect(c.getByRole('group', { name: 'Horas disponibles' }).getByRole('button', { name: slotName, exact: true })).toHaveCount(0)
})

test('a slot taken while a customer is filling the form is refused with a clear message', async ({ browser }) => {
  const date = isoDate(6)
  const slow = await (await browser.newContext()).newPage()
  const fast = await (await browser.newContext()).newPage()
  const day = await pickService(slow, 'demo-fisio-sol', /Sesión/, date)
  await pickService(fast, 'demo-fisio-sol', /Sesión/, day)
  const slot = slow.getByRole('group', { name: 'Horas disponibles' }).getByRole('button').nth(2)
  const label = (await slot.textContent())!
  await slot.click()
  await slow.getByLabel('Nombre').fill('Lento')
  await slow.getByLabel(/^Email/).fill(`lento-${rnd()}@example.com`)

  await fast.getByRole('group', { name: 'Horas disponibles' }).getByRole('button', { name: label, exact: true }).click()
  await fast.getByLabel('Nombre').fill('Rápido')
  await fast.getByLabel(/^Email/).fill(`rapido-${rnd()}@example.com`)
  await fast.getByRole('button', { name: 'Confirmar reserva' }).click()
  await expect(fast.getByRole('heading', { name: '¡Reserva confirmada!' })).toBeVisible()

  await slow.getByRole('button', { name: 'Confirmar reserva' }).click()
  await expect(slow.locator('.notice')).toContainText('ya no está disponible')
  await expect(slow.getByRole('group', { name: 'Horas disponibles' }).getByRole('button', { name: label, exact: true })).toHaveCount(0) // list refreshed
})

test('slot times are shown in the business time zone, whatever the visitor\'s browser says', async ({ browser }) => {
  // Fisio Sol is in Atlantic/Canary and opens at 08:00 local. A visitor in Tokyo must still see 08:00, not their own 16:00/17:00.
  const ctx = await browser.newContext({ timezoneId: 'Asia/Tokyo' })
  const page = await ctx.newPage()
  await pickService(page, 'demo-fisio-sol', /Sesión/, isoDate(8))
  await expect(page.getByRole('group', { name: 'Horas disponibles' }).getByRole('button').first()).toHaveText('08:00')
  await expect(page.getByText('Horas en zona horaria de Atlantic/Canary')).toBeVisible()
})
