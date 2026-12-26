import { afterAll, beforeAll, test, expect } from 'vitest'
import { start } from '../server/main.ts'
import { pool } from '../server/db.ts'
import type { Group } from '../shared/group.ts'
import type { Result } from '../shared/types.ts'
let server: Awaited<ReturnType<typeof start>>
beforeAll(async () => {
  server = await start(0)
})
afterAll(async () => {
  await server.close()
})
async function client(diet = 'veg', allergens: string[] = [], city = 'Bengaluru') {
  const issue = await fetch(server.url + '/api/eval/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ diet, allergens, city }),
  })
  const { token } = await issue.json()
  return async (path: string, body?: object, method = body ? 'POST' : 'GET') => {
    const response = await fetch(server.url + '/api/' + path, {
      method,
      headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    })
    return (await response.json()) as Result & { group: Group; invite: string; groups: Group[] }
  }
}
async function shared() {
  const host = await client(),
    guest = await client()
  const { group, invite } = await host('groups', { restaurant_id: 'R001' })
  const path = 'groups/' + group.id
  await guest('groups/join', { token: invite })
  return { host, guest, invite, path, id: group.id }
}
const item = { dish_id: 'D0001', quantity: 1 }
test('private summary and membership authorization', async () => {
  const { host, guest, path } = await shared()
  const visitor = await client()
  expect((await visitor(path)).code).toBe('NOT_FOUND')
  expect((await visitor(path + '/items', item)).code).toBe('NOT_FOUND')
  const joined = await guest(path)
  expect(joined.group.host).toBe(false)
  expect(joined.group.members).toHaveLength(2)
  expect(JSON.stringify(joined)).not.toMatch(
    /address|lat"|lng"|token|user_id|allergen|budget|invite|order_id/,
  )
  for (const op of ['invite', 'close', 'collect', 'reopen'])
    expect((await guest(path + '/' + op, {})).code).toBe('FORBIDDEN')
  expect((await host(path)).group.host).toBe(true)
})
test('invite rotation, city isolation and expiry', async () => {
  const { host, path, id, invite } = await shared()
  const token = (await host(path + '/invite', {})).invite
  const visitor = await client()
  expect((await visitor('groups/join', { token: invite })).code).toBe('INVITE_INVALID')
  expect((await (await client('veg', [], 'Delhi'))('groups/join', { token })).code).toBe('CITY_MISMATCH')
  await pool.query("update group_orders set expires_at=now()-interval '1 minute' where id=$1", [id])
  expect((await visitor('groups/join', { token })).code).toBe('INVITE_INVALID')
})
test('individual budget, allergy and restaurant checks', async () => {
  const { guest, path } = await shared()
  await guest('profile', { budget: 300, allergens: ['peanut'] }, 'PATCH')
  for (const [dish_id, code] of [
    ['D0001', 'BUDGET_EXCEEDED'],
    ['D0002', 'DIET_CONFLICT'],
    ['D0010', 'ALLERGEN_CONFLICT'],
    ['D0026', 'CART_RESTAURANT_CONFLICT'],
  ]) {
    expect((await guest(path + '/items', { dish_id, quantity: 1 })).code).toBe(code)
  }
  expect((await guest(path)).group.total).toBe(0)
})
test('collection rechecks host and rolls back all lines', async () => {
  const { host, guest, path } = await shared()
  await host(path + '/items', item)
  await guest(path + '/items', { dish_id: 'D0010', quantity: 1 })
  await host('profile', { allergens: ['peanut'] }, 'PATCH')
  expect((await host(path + '/collect', {})).code).toBe('ALLERGEN_CONFLICT')
  expect((await host('tools/view_cart', {})).cart?.items).toHaveLength(0)
  expect((await host(path)).group.status).toBe('OPEN')
})
test('a participant changing allergies after preview blocks placement', async () => {
  const { host, guest, path } = await shared()
  await guest(path + '/items', { dish_id: 'D0010', quantity: 1 })
  await host(path + '/collect', {})
  const { confirmation_id } = await host('tools/preview_order', {})
  await guest('profile', { allergens: ['peanuts'] }, 'PATCH')
  expect((await host('tools/place_order', { confirmation_id })).code).toBe('GROUP_CONFLICT')
  expect((await host('tools/get_order_history', {})).orders).toEqual([])
})
test('frozen group cannot be modified and reopening invalidates previews', async () => {
  const { host, guest, path } = await shared()
  await guest(path + '/items', item)
  await host(path + '/collect', {})
  const { confirmation_id } = await host('tools/preview_order', {})
  expect((await guest(path + '/items', item)).code).toBe('GROUP_LOCKED')
  expect((await host('tools/update_cart_item', { ...item, quantity: 2 })).code).toBe('GROUP_LOCKED')
  expect((await host(path + '/reopen', {})).group.status).toBe('OPEN')
  await guest(path + '/items', { ...item, quantity: 2 })
  await host(path + '/collect', {})
  expect((await host('tools/place_order', { confirmation_id })).code).toBe('CART_CHANGED')
})
test('coalesces shared dish, preserves subtotals and restricts checkout to host', async () => {
  const { host, guest, path, id } = await shared()
  await Promise.all([guest(path + '/items', item), host(path + '/items', { ...item, quantity: 2 })])
  const { group } = await host(path + '/collect', {})
  expect(group.members.map((m) => m.subtotal)).toEqual([686, 343])
  expect(group.total).toBe(1029)
  const { preview, confirmation_id } = await host('tools/preview_order', {})
  expect(preview?.cart.group_id).toBe(id)
  expect(preview?.cart.items).toHaveLength(1)
  expect((await guest('tools/place_order', { confirmation_id })).code).toBe('CONFIRMATION_INVALID')
  const { order } = await host('tools/place_order', { confirmation_id })
  expect(order?.total).toBe(1029)
  expect((await guest(path)).group.status).toBe('ORDERED')
  expect((await guest('tools/get_order_history', {})).orders).toEqual([])
  expect((await host('tools/view_cart', {})).cart?.group_id).toBeUndefined()
})
test('collection does not displace host cart', async () => {
  const { host, guest, path } = await shared()
  await guest(path + '/items', item)
  await host('tools/add_to_cart', item)
  expect((await host(path + '/collect', {})).code).toBe('CART_RESTAURANT_CONFLICT')
  expect((await host('tools/view_cart', {})).cart?.total).toBe(343)
})
