import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Result } from '../shared/types.ts'

const url = new URL(process.env.BASE_URL ?? 'http://localhost:3000')
if (
  (url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) ||
  url.username ||
  url.password ||
  url.pathname !== '/' ||
  url.search ||
  url.hash
)
  throw Error('Use an HTTPS origin or local HTTP loopback')
async function request(path: string, init?: RequestInit) {
  const res = await fetch(new URL(path, url), {
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    ...init,
  })
  return res
}
for (const path of ['/', '/health', '/ready']) assert.equal((await request(path)).status, 200, path)
assert.equal((await request('/mcp')).status, 401)
const auth = await request('/api/eval/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ diet: 'veg', allergens: ['peanuts'], city: 'Bengaluru', budget: 500 }),
})
assert.equal(auth.status, 200)
const { token } = await auth.json()
assert.equal(typeof token, 'string')
const headers = { Authorization: 'Bearer ' + token }
const client = new Client({ name: 'twiggy-smoke', version: '1.0.0' })
try {
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', url), {
      requestInit: { headers, redirect: 'error' },
    }),
  )
  const { tools } = await client.listTools()
  for (const name of [
    'search_restaurants',
    'get_menu',
    'add_to_cart',
    'view_cart',
    'preview_order',
    'place_order',
    'track_order',
    'cancel_order',
  ]) {
    assert(
      tools.find((t) => t.name === name && t.inputSchema && t.outputSchema),
      name,
    )
  }
  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({ name, arguments: args })
    const value = result.structuredContent as Result | undefined
    assert(value?.ok, name + ' failed: ' + (value?.code ?? 'invalid result'))
    return value
  }
  const search = await call('search_restaurants', {
    min_spice: 4,
    max_total: 299.99,
    max_eta_minutes: 30,
  })
  const dish = search.dishes?.[0]
  assert(
    dish &&
      dish.eligible &&
      dish.price < 300 &&
      dish.veg_type === 'veg' &&
      !dish.allergens.includes('peanut'),
  )
  await call('get_menu', { restaurant_id: dish.restaurant_id })
  await call('add_to_cart', { dish_id: dish.dish_id, quantity: 1 })
  const { preview, confirmation_id } = await call('preview_order')
  assert(
    preview &&
      confirmation_id &&
      preview.cart.total === dish.price &&
      !preview.requires_additional_confirmation,
  )
  const stream = await request('/api/events', { headers })
  assert(stream.headers.get('content-type')?.includes('text/event-stream'))
  const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader()
  try {
    assert((await reader.read()).value?.includes('retry:'))
    const { order } = await call('place_order', { confirmation_id })
    assert(order?.order_id)
    const order_id = order.order_id
    assert((await call('track_order', { order_id })).order?.cancellable)
    const event = await reader.read()
    assert(event.value?.includes(order_id))
    assert.equal((await call('cancel_order', { order_id })).order?.status, 'CANCELLED')
    assert.equal((await call('view_cart')).cart?.total, 0)
  } finally {
    await reader.cancel()
  }
  console.log(
    'Verified HTTP health, authentication, ' +
      tools.length +
      ' MCP tools, simulated checkout, SSE and cancellation at ' +
      url.origin,
  )
} finally {
  await client.close()
}
