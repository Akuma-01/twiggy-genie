import pg from 'pg'
import { env, log } from './config.ts'
export type Db = pg.PoolClient
export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  max: 20,
  connectionTimeoutMillis: 5000,
  statement_timeout: 10000,
  idle_in_transaction_session_timeout: 15000,
})
pool.on('error', () => log.error('PostgreSQL connection interrupted'))
export async function tx<T>(fn: (db: Db) => Promise<T>) {
  const db = await pool.connect()
  try {
    await db.query('begin')
    const result = await fn(db)
    await db.query('commit')
    return result
  } catch (err) {
    await db.query('rollback').catch(() => {})
    throw err
  } finally {
    db.release()
  }
}
