import pg from 'pg'

const DEFAULT_URL = 'postgres://reservas:reservas@localhost:54329/reservas'

// One pool per process. In dev, Next re-evaluates modules on every change, so the pool is parked on globalThis.
const globalForPool = globalThis as unknown as { __pool?: pg.Pool }

export function pool(): pg.Pool {
  globalForPool.__pool ??= new pg.Pool({ connectionString: process.env.DATABASE_URL ?? DEFAULT_URL, max: 10 })
  return globalForPool.__pool
}

export async function query<T extends pg.QueryResultRow = any>(text: string, params: unknown[] = []): Promise<pg.QueryResult<T>> {
  return pool().query<T>(text, params)
}

export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    client.release()
  }
}

/** Postgres error code for exclusion_violation: the overlap constraint refused the row. */
export const EXCLUSION_VIOLATION = '23P01'
export const UNIQUE_VIOLATION = '23505'

export function isPgError(e: unknown, code: string): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: string }).code === code
}
