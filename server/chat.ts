import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import type { Express } from 'express'
import { z } from 'zod'
import { turn, type AgentState } from '../agent/index.ts'
import type { Result, Trace, Turn } from '../shared/types.ts'
import { authenticate, issue, profile } from './auth.ts'
import { tx, pool } from './db.ts'
import { hash, reject } from './domain.ts'
import { dishId } from './tools.ts'
import { connect } from './mcp.ts'
import { safeFault } from './http.ts'
import { log } from './config.ts'

// Keep pending capabilities usable across restarts, limited to the originating session.
function pending(value: string, key: string, encode: boolean) {
  const k = Buffer.from(hash('twiggy:pending:' + key), 'hex')
  if (encode) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', k, iv)
    const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')
  }
  try {
    const buf = Buffer.from(value, 'base64url')
    const cipher = createDecipheriv('aes-256-gcm', k, buf.subarray(0, 12))
    cipher.setAuthTag(buf.subarray(12, 28))
    return Buffer.concat([cipher.update(buf.subarray(28)), cipher.final()]).toString('utf8')
  } catch {
    return undefined
  }
}
function trace(name: string, args: Record<string, unknown>, result: Result, start: number): Trace {
  const input = Object.fromEntries(
    Object.entries(args).filter(([key]) => !['confirmation_id', 'reason', 'order_id'].includes(key)),
  )
  const cart = result.cart ?? result.preview?.cart
  const output = {
    weather: result.weather?.source,
    restaurants: result.restaurants?.length,
    dishes: result.dishes?.length,
    orders: result.orders?.length,
    stage: result.preview?.stage,
    items: cart?.items.length,
    total: cart?.total ?? result.order?.total,
    status: result.order?.status,
    warnings: cart?.warnings,
  }
  return {
    name,
    input,
    output,
    duration_ms: Math.round(performance.now() - start),
    ok: result.ok,
    code: result.code,
  }
}
const body = z.strictObject({
  message: z.string().trim().min(1).max(1200),
  conversation_id: z.uuid().optional(),
  turn_id: z.uuid().optional(),
  add_dish_id: dishId.optional(),
})
export function chatRoutes(app: Express, base: () => string) {
  app.get('/api/conversations', async (req, res) => {
    const { user } = await authenticate(req)
    const { rows } = await pool.query(
      'select id conversation_id,title,updated_at from conversations where user_id=$1 order by updated_at desc limit 100',
      [user],
    )
    res.json({ conversations: rows })
  })
  app.get('/api/conversations/:id', async (req, res) => {
    const { user } = await authenticate(req)
    const id = z.uuid().parse(req.params.id)
    const result = await pool.query(
      'select t.content from conversations c left join turns t on t.conversation_id=c.id where c.user_id=$1 and c.id=$2 order by t.created_at',
      [user, id],
    )
    if (!result.rowCount) reject('NOT_FOUND', 'Chat not found.', 404)
    res.json({ turns: result.rows.map((r) => r.content).filter(Boolean) })
  })
  app.post('/api/chat', async (req, res) => {
    const { user, key } = await authenticate(req)
    const input = body.parse(req.body)
    const { message, add_dish_id } = input
    const turn_id = randomUUID()
    const { conversation_id, state, token, p } = await tx(async (db) => {
      const id = input.conversation_id ?? randomUUID()
      if (!input.conversation_id)
        await db.query('insert into conversations(id,user_id,title) values($1,$2,$3)', [
          id,
          user,
          message.slice(0, 80),
        ])
      // The lease serializes one conversation without holding a connection during an LLM request.
      const claim = await db.query(
        `update conversations set lease=$3,busy_until=now()+interval '70 seconds'
 where id=$1 and user_id=$2 and last_turn is not distinct from $4::uuid
 and (busy_until is null or busy_until<now()) returning state`,
        [id, user, turn_id, input.turn_id],
      )
      if (!claim.rowCount) reject('STALE_TURN', 'This chat changed. Reopen it to see the latest reply.')
      const state: AgentState = claim.rows[0].state
      if (state.pending) state.pending = pending(state.pending, key, false)
      return {
        conversation_id: id,
        state,
        token: (await issue(db, user, 'agent')).token,
        p: await profile(db, user),
      }
    })
    const stream = req.get('accept')?.includes('application/x-ndjson')
    if (stream) {
      res.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' })
      res.flushHeaders()
    }
    const send = (event: object) => {
      if (stream && !res.destroyed) res.write(JSON.stringify(event) + '\n')
    }
    const traces: Trace[] = []
    let client: Awaited<ReturnType<typeof connect>> | undefined
    try {
      const { reply, state: next } = await turn({
        message,
        profile: p,
        state,
        add_dish_id,
        call: async (name, args) => {
          send({ type: 'tool', name })
          const start = performance.now()
          let result: Result
          try {
            client ??= await connect(base(), token)
            result = await client.call(name, args)
          } catch {
            result = {
              ok: false,
              message: 'Unable to verify the action. Check your cart or orders first.',
            }
          }
          const t = trace(name, args, result, start)
          traces.push(t)
          send({ type: 'trace', trace: t })
          return result
        },
      })
      if (next.pending) next.pending = pending(next.pending, key, true)
      const content: Turn = { ...reply, conversation_id, message, turn_id, traces }
      await tx(async (db) => {
        const saved = await db.query(
          'update conversations set state=$1,last_turn=$2,updated_at=now(),lease=null,busy_until=null where user_id=$3 and id=$4 and lease=$2 returning id',
          [next, turn_id, user, conversation_id],
        )
        if (!saved.rowCount) reject('STALE_TURN', 'Chat changed. Reopen it to check your order.')
        await db.query('insert into turns(id,conversation_id,content) values($1,$2,$3)', [
          turn_id,
          conversation_id,
          content,
        ])
      })
      log.info(
        { id: res.locals.requestId, tools: traces.length, usage: reply.usage, kind: reply.kind },
        'chat',
      )
      if (stream) {
        for (const text of reply.text.match(/(?:\S+\s*){1,5}/g) ?? []) {
          send({ type: 'text', text })
          await new Promise<void>((resolve) => setImmediate(resolve))
        }
        send({ type: 'done', turn: content })
        res.end()
      } else res.json(content)
    } catch (err) {
      await pool.query(
        "update conversations set lease=null,busy_until=null,state=state-'pending' where user_id=$1 and id=$2 and lease=$3",
        [user, conversation_id, turn_id],
      )
      if (!stream) throw err
      const fault = safeFault(err)
      send({ type: 'error', code: fault.code, message: fault.message })
      res.end()
    } finally {
      await client?.close().catch(() => {})
      await pool.query("delete from tokens where digest=$1 and kind='agent'", [hash(token)])
    }
  })
}
