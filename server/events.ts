import type { Express, Response } from 'express'
import pg from 'pg'
import { env, log } from './config.ts'
import { pool, tx } from './db.ts'
import { advance, history } from './orders.ts'
import { authenticate } from './auth.ts'
import { hash } from './domain.ts'
export async function live(app: Express) {
  const streams = new Map<Response, { user: string; digest: string }>()
  app.get('/api/events', async (req, res) => {
    const { user, key } = await authenticate(req)
    res.set({
      'Content-Type': 'text/event-stream',
      'X-Accel-Buffering': 'no',
      'Cache-Control': 'no-cache, no-transform',
    })
    res.write('retry: 3000\n\n')
    streams.set(res, { user, digest: hash(key) })
    res.on('close', () => streams.delete(res))
    const orders = await tx((db) => history(db, user))
    for (const order of orders.slice(0, 5).reverse())
      res.write('data: ' + JSON.stringify({ order }) + '\n\n')
  })
  let listener: pg.Client,
    stopped = false
  async function listen() {
    listener = new pg.Client({ connectionString: env.DATABASE_URL })
    listener.on('error', () => log.warn('Order listener disconnected'))
    listener.on('end', () => {
      if (!stopped) {
        for (const res of streams.keys()) res.end()
        setTimeout(() => {
          if (!stopped) void listen().catch(() => log.warn('Reconnecting order listener'))
        }, 1500).unref()
      }
    })
    listener.on('notification', (msg) => {
      if (!msg.payload || !streams.size) return
      const { user, id } = JSON.parse(msg.payload)
      for (const [res, owner] of streams)
        if (owner.user === user) {
          void tx(async (db) => {
            const allowed = await db.query(
              'select 1 from tokens where user_id=$1 and digest=$2 and expires_at>now()',
              [user, owner.digest],
            )
            if (!allowed.rowCount) {
              res.end()
              return
            }
            const order = (await history(db, user, id))[0]
            if (!res.write('data: ' + JSON.stringify({ order }) + '\n\n')) res.end()
          }).catch(() => res.end())
        }
    })
    await listener.connect()
    await listener.query('listen twiggy_orders')
  }
  await listen()
  let advancing = false
  const worker = setInterval(async () => {
    if (advancing) return
    advancing = true
    try {
      await advance()
    } catch {
      log.warn('Will retry order transitions')
    } finally {
      advancing = false
    }
  }, 750)
  const keepalive = setInterval(() => {
    for (const res of streams.keys()) res.write(': connected\n\n')
    void pool
      .query('delete from tokens where expires_at<now()')
      .catch(() => log.warn('Token cleanup deferred'))
  }, 20000)
  return async () => {
    stopped = true
    clearInterval(worker)
    clearInterval(keepalive)
    for (const res of streams.keys()) res.end()
    await listener.end()
  }
}
