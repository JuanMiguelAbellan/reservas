import { expect, test } from '@playwright/test'
import { login, rnd } from './helpers'

test('a new owner registers, configures a service and gets a working public page', async ({ page, browser }) => {
  const id = rnd()
  await page.goto('/register')
  await page.getByLabel('Nombre del negocio').fill(`Taller ${id}`)
  await page.getByLabel('Dirección de tu página').fill(`taller-${id}`)
  await page.getByLabel('Tu email').fill(`owner-${id}@example.com`)
  await page.getByLabel(/^Contraseña/).fill('una-contraseña-larga')
  await page.getByRole('button', { name: 'Crear negocio' }).click()
  await expect(page).toHaveURL(/\/dashboard/)

  await page.getByRole('link', { name: 'Servicios' }).click()
  await page.getByLabel('Nombre', { exact: true }).fill('Revisión')
  await page.getByLabel('Duración (min)').fill('30')
  await page.getByRole('button', { name: 'Añadir' }).click()
  await expect(page.getByRole('cell', { name: 'Revisión' })).toBeVisible()

  const visitor = await (await browser.newContext()).newPage()
  await visitor.goto(`/b/taller-${id}`)
  await expect(visitor.getByRole('heading', { name: `Taller ${id}` })).toBeVisible()
  await expect(visitor.getByRole('button', { name: /Revisión/ })).toBeVisible()

  await page.getByRole('link', { name: 'Ausencias' }).click()
  await expect(page.getByText('No hay ausencias programadas.')).toBeVisible()
  await page.getByRole('button', { name: 'Salir' }).click()
  await page.goto('/dashboard')
  await expect(page).toHaveURL(/\/login/) // logged out: the session is really gone
})

test('registering with a taken address or email shows a friendly error', async ({ page }) => {
  await page.goto('/register')
  await page.getByLabel('Nombre del negocio').fill('Otra')
  await page.getByLabel('Dirección de tu página').fill('demo-padel-norte')
  await page.getByLabel('Tu email').fill(`x-${rnd()}@example.com`)
  await page.getByLabel(/^Contraseña/).fill('una-contraseña-larga')
  await page.getByRole('button', { name: 'Crear negocio' }).click()
  await expect(page.locator('.notice')).toHaveText('Esa dirección ya está en uso.')
})

test('the dashboard is closed to visitors, forged cookies and crafted error codes', async ({ page, context }) => {
  for (const path of ['/dashboard', '/dashboard/servicios', '/dashboard/horario', '/dashboard/ausencias', '/dashboard/emails']) {
    await page.goto(path)
    await expect(page).toHaveURL(/\/login/)
  }
  await context.addCookies([{ name: 'session', value: 'forged-value', url: 'http://localhost:3100' }])
  await page.goto('/dashboard')
  await expect(page).toHaveURL(/\/login/)
  await page.goto('/login?e=<script>alert(1)</script>')
  await expect(page.locator('.notice')).toHaveCount(0) // unknown codes print nothing: no attacker-chosen text on the page
})

test('wrong password and unknown account give the same message', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Email').fill('demo-padel@demo.dev')
  await page.getByLabel('Contraseña').fill('wrong-password')
  await page.getByRole('button', { name: 'Entrar' }).click()
  const wrong = await page.locator('.notice').textContent()
  await page.getByLabel('Email').fill(`nobody-${rnd()}@example.com`)
  await page.getByLabel('Contraseña').fill('wrong-password')
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.locator('.notice')).toHaveText(wrong!)
})

test('owners only see their own business', async ({ page }) => {
  await login(page, 'demo-alba@demo.dev')
  await expect(page.getByText('Peluquería Alba').first()).toBeVisible()
  await expect(page.getByText('Pista 1')).toHaveCount(0) // Pádel Norte's data never leaks into Alba's dashboard
})

test('the cron endpoint refuses callers without the secret', async ({ request }) => {
  expect((await request.get('/api/cron/reminders')).status()).toBe(401)
  expect((await request.get('/api/cron/reminders', { headers: { authorization: 'Bearer wrong' } })).status()).toBe(401)
  const ok = await request.get('/api/cron/reminders', { headers: { authorization: 'Bearer e2e-cron-secret-0123456789' } })
  expect(ok.status()).toBe(200)
  expect(await ok.json()).toMatchObject({ queued: expect.any(Number) })
})

test('the slots API validates its input and does not leak across businesses', async ({ request }) => {
  expect((await request.get('/api/b/demo-padel-norte/slots?service=nope&date=2030-01-01')).status()).toBe(400)
  expect((await request.get('/api/b/demo-padel-norte/slots?service=00000000-0000-4000-8000-000000000000&date=2030-01-01')).status()).toBe(404)
  expect((await request.get('/api/b/no-such-business/slots?service=00000000-0000-4000-8000-000000000000&date=2030-01-01')).status()).toBe(404)
})

test('mobile: the dashboard never scrolls sideways and the Cancel button is reachable', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const page = await ctx.newPage()
  await login(page, 'demo-alba@demo.dev')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
  const cancel = page.getByRole('button', { name: 'Cancelar' }).first()
  await expect(cancel).toBeVisible()
  const box = (await cancel.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(390) // inside the viewport, not off to the right
  await page.goto('/b/demo-peluqueria-alba')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
})
