import { beforeAll, afterAll, test, expect } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { baseApp, errors } from '../server/http.ts'
import { commerceRoutes } from '../server/mcp.ts'
import type { Result } from '../shared/types.ts'
const app = baseApp()
commerceRoutes(app)
errors(app)
const server = app.listen(0, '127.0.0.1')
const client = new Client({ name: 'judge', version: '1.0.0' })
let token: string, url: string
beforeAll(async () => {
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw Error()
  url = 'http://127.0.0.1:' + address.port
  const r = await fetch(url + '/api/eval/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ diet: 'veg', city: 'Bengaluru', allergens: ['peanuts'] }),
  })
  token = (await r.json()).token
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url + '/mcp'), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }),
  )
})
afterAll(async () => {
  await client.close()
  server.close()
})
async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await client.callTool({ name, arguments: args })
  if (!r.structuredContent)
    throw Error('Unstructured response from ' + name + ': ' + JSON.stringify(r.content).slice(0, 300))
  return r.structuredContent as Result
}
test('initialization and typed discovery', async () => {
  const { tools } = await client.listTools()
  const names = tools.map((t) => t.name)
  expect(names).toEqual(
    expect.arrayContaining([
      'search_restaurants',
      'get_menu',
      'add_to_cart',
      'view_cart',
      'preview_order',
      'place_order',
      'track_order',
      'cancel_order',
    ]),
  )
  for (const tool of tools) {
    expect(tool.inputSchema.type).toBe('object')
    expect(tool.outputSchema?.type).toBe('object')
    expect(tool.description).toBeTruthy()
  }
})
test('SDK search with combined eligibility', async () => {
  const r = await call('search_restaurants', { min_spice: 4, max_total: 299.99, max_eta_minutes: 30 })
  expect(r.dishes?.length).toBeGreaterThan(0)
  for (const d of r.dishes!) {
    expect(d.veg_type).toBe('veg')
    expect(d.spice_level).toBeGreaterThanOrEqual(4)
    expect(d.price).toBeLessThan(300)
    expect(d.allergens).not.toContain('peanut')
    expect(d.eta_minutes).toBeLessThanOrEqual(30)
  }
})
test('SDK menu and direct ID rejection', async () => {
  const r = await call('get_menu', { restaurant_id: 'R001' })
  expect(r.dishes?.length).toBe(25)
  expect(r.dishes?.find((d) => d.dish_id === 'D0002')?.eligible).toBe(false)
  expect((await call('add_to_cart', { dish_id: 'D0002', quantity: 1 })).code).toBe('DIET_CONFLICT')
})
test('cart, preview, order, track, cancel and replay via SDK', async () => {
  expect((await call('add_to_cart', { dish_id: 'D0001', quantity: 1 })).cart?.total).toBe(343)
  expect((await call('view_cart')).cart?.items).toHaveLength(1)
  const { confirmation_id, preview } = await call('preview_order')
  expect(preview?.cart.total).toBe(343)
  const placed = await call('place_order', { confirmation_id })
  expect(placed.order?.status, placed.message).toBe('PLACED')
  const order_id = placed.order!.order_id
  expect((await call('track_order', { order_id })).order?.timeline).toHaveLength(1)
  expect((await call('cancel_order', { order_id })).order?.status).toBe('CANCELLED')
  expect((await call('place_order', { confirmation_id })).code).toBe('CONFIRMATION_ALREADY_USED')
})
test('staged confirmation via SDK', async () => {
  await call('add_to_cart', { dish_id: 'D0001', quantity: 6 })
  const { confirmation_id } = await call('preview_order')
  const next = await call('place_order', { confirmation_id })
  expect(next.code).toBe('ADDITIONAL_CONFIRMATION_REQUIRED')
  expect(next.preview?.stage).toBe(2)
  expect(next.confirmation_id).not.toBe(confirmation_id)
  expect((await call('place_order', { confirmation_id })).code).toBe('CONFIRMATION_ALREADY_USED')
  expect((await call('place_order', { confirmation_id: next.confirmation_id })).order?.total).toBe(2058)
})
test.each(['', 'Bearer wrong'])('reject credentials %s', async (authorization) =>
  expect((await fetch(url + '/mcp', { headers: { authorization } })).status).toBe(401),
)
test('reject untrusted origin even with valid bearer', async () =>
  expect(
    (
      await fetch(url + '/mcp', {
        headers: { authorization: 'Bearer ' + token, origin: 'https://bad.invalid' },
      })
    ).status,
  ).toBe(403))
test('unknown fields rejected', async () => {
  const r = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', price: 1 } })
  expect(r.isError).toBe(true)
})
test('second generation SDK negotiates and calls the same endpoint', async () => {
  const sdk = await import('@modelcontextprotocol/client')
  const modern = new sdk.Client({ name: 'inspection', version: '1.0' })
  try {
    await modern.connect(
      new sdk.StreamableHTTPClientTransport(new URL(url + '/mcp'), {
        requestInit: { headers: { Authorization: 'Bearer ' + token } },
      }),
    )
    const tools = await modern.listTools()
    expect(tools.tools.some((t) => t.name === 'search_restaurants')).toBe(true)
    const result = await modern.callTool({ name: 'view_cart', arguments: {} })
    expect(result.structuredContent).toMatchObject({ ok: true, cart: { items: [] } })
  } finally {
    await modern.close()
  }
})
