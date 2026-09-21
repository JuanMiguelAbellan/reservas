import { defineConfig, devices } from '@playwright/test'

const PORT = 3100

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure', ...devices['Desktop Chrome'] },
  webServer: {
    command: `npx next start -p ${PORT}`, // `npm run test:e2e` recreates the database and builds first
    url: `http://localhost:${PORT}/login`, // a page that does not touch the database, so readiness never depends on it
    reuseExistingServer: !process.env.CI,
    env: { DATABASE_URL: process.env.E2E_DATABASE_URL ?? 'postgres://reservas:reservas@localhost:54329/reservas_e2e', CRON_SECRET: 'e2e-cron-secret-0123456789', APP_URL: `http://localhost:${PORT}` },
  },
})
