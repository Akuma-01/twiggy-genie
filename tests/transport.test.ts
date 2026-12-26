import { afterAll, beforeAll, test, expect } from 'vitest'
import { randomUUID } from 'node:crypto'
import { start } from '../server/main.ts'
import { env } from '../server/config.ts'
import { connect } from '../server/mcp.ts'
import { pool } from '../server/db.ts'
import { hash } from '../server/domain.ts'
let service: Awaited<ReturnType<typeof start>>
beforeAll(async () => {
  service = await start(0)
})
afterAll(async () => {
  await service.close()
})
async function post(path: string, body: object = {}, headers: Record<string, string> = {}) {
  return fetch(service.url + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}
async function evaluation() {
  const response = await post('/api/eval/token', { city: 'Bengaluru', diet: 'veg', allergens: [] })
  return (await response.json()).token as string
}
const bearer = (key: string) => ({ Authorization: 'Bearer ' + key })
test('web sessions, external access and revocation are independent', async () => {
  const user = await post('/api/auth/signup', {
    email: randomUUID() + '@example.test',
    password: randomUUID(),
  })
  const cookie = user.headers.get('set-cookie')!.split(';')[0]
  const browser = { cookie, origin: env.PUBLIC_URL }
  expect((await post('/api/mcp/token', {}, { cookie })).status).toBe(403)
  expect((await post('/mcp', {}, browser)).status).toBe(401)
  const credential = (await (await post('/api/mcp/token', {}, browser)).json()).token
  const mcp = await connect(service.url, credential)
  try {
    expect((await mcp.call('get_profile', {})).profile?.account_type).toBe('user')
    expect((await post('/api/chat', { message: 'show cart' }, bearer(credential))).status).toBe(401)
    const removed = await fetch(service.url + '/api/mcp/token', { method: 'DELETE', headers: browser })
    expect(removed.ok).toBe(true)
    expect((await post('/mcp', {}, bearer(credential))).status).toBe(401)
    expect((await post('/api/tools/view_cart', {}, browser)).ok).toBe(true)
  } finally {
    await mcp.close()
  }
})
test('database stores a digest and rejects expired evaluation credentials', async () => {
  const key = await evaluation()
  const stored = (
    await pool.query('select digest from tokens where digest in ($1,$2)', [key, hash(key)])
  ).rows
  expect(stored.map((t) => t.digest === hash(key))).toEqual([true])
  await pool.query("update tokens set expires_at=now()-interval '1 second' where digest=$1", [hash(key)])
  expect((await post('/mcp', {}, bearer(key))).status).toBe(401)
})
test('stateless clients cannot override identity with session headers', async () => {
  const owner = await evaluation()
  const stranger = await evaluation()
  const one = await connect(service.url, owner),
    two = await connect(service.url, stranger)
  try {
    await one.call('add_to_cart', { dish_id: 'D0001' })
    const preview = await one.call('preview_order', {})
    expect((await two.call('place_order', { confirmation_id: preview.confirmation_id })).code).toBe(
      'CONFIRMATION_INVALID',
    )
    expect((await two.call('view_cart', {})).cart?.items).toHaveLength(0)
    const headers = {
      ...bearer(stranger),
      'Mcp-Session-Id': 'arbitrary-session',
      Accept: 'application/json, text/event-stream',
    }
    const result = await post(
      '/mcp',
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'view_cart', arguments: {} } },
      headers,
    )
    expect((await result.json()).result.structuredContent.cart.total).toBe(0)
  } finally {
    await one.close()
    await two.close()
  }
})
test('live events and reconnect snapshots omit another buyer’s order', async () => {
  const owner = await evaluation()
  const stranger = await evaluation()
  async function open() {
    const response = await fetch(service.url + '/api/events', {
      headers: bearer(owner),
      signal: AbortSignal.timeout(4000),
    })
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    return response.body!.pipeThrough(new TextDecoderStream()).getReader()
  }
  async function place(key: string) {
    const headers = bearer(key)
    await post('/api/tools/add_to_cart', { dish_id: 'D0001' }, headers)
    const { confirmation_id } = await (await post('/api/tools/preview_order', {}, headers)).json()
    const { order } = await (await post('/api/tools/place_order', { confirmation_id }, headers)).json()
    return order.order_id as string
  }
  const reader = await open()
  let live = (await reader.read()).value ?? ''
  const foreign = await place(stranger)
  const own = await place(owner)
  while (!live.includes(own)) live += (await reader.read()).value
  expect(live).not.toContain(foreign)
  await reader.cancel()
  const reconnect = await open()
  let initial = ''
  while (!initial.includes(own)) initial += (await reconnect.read()).value
  expect(initial).not.toContain(foreign)
  await reconnect.cancel()
})
