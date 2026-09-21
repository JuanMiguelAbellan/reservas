// Fresh, seeded database for every end-to-end run, so tests never depend on what an earlier run left behind.
import { spawnSync } from 'node:child_process'
import pg from 'pg'
import { migrate } from './migrate'

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgres://reservas:reservas@localhost:54329/postgres'
const NAME = 'reservas_e2e'

const admin = new pg.Client({ connectionString: ADMIN_URL })
await admin.connect()
await admin.query(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`)
await admin.query(`CREATE DATABASE ${NAME}`)
await admin.end()

const url = new URL(ADMIN_URL)
url.pathname = `/${NAME}`
await migrate(url.toString())
const seed = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/seed.ts'], { env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'inherit' })
process.exit(seed.status ?? 1)
