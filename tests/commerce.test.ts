import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { beforeAll, afterAll, expect, test } from 'vitest'
import { pool } from '../server/db.ts'
import { execute } from '../server/tools.ts'
import { advance, schedule } from '../server/orders.ts'
import { hash } from '../server/domain.ts'
import type { Result } from '../shared/types.ts'

// Reprice or close restaurants only inside a new, private copy. The live
// simulator and other test files never use this schema.
const schema = 'commerce_' + randomUUID().replaceAll('-', '')
const previous = process.env.PGOPTIONS
beforeAll(async () => {
  process.env.PGOPTIONS = '-c search_path=' + schema
  await pool.query('create schema ' + schema)
  expect((await pool.query('select current_schema()')).rows[0].current_schema).toBe(schema)
  for (const file of (await readdir('migrations')).filter((n) => n.endsWith('.sql')).sort()) {
    await pool.query(await readFile('migrations/' + file, 'utf8'))
  }
  await pool.query('insert into restaurants select * from public.restaurants')
  await pool.query('insert into dishes select * from public.dishes')
})
afterAll(async () => {
  await pool.query('drop schema if exists ' + schema + ' cascade')
  await pool.end()
  if (previous === undefined) delete process.env.PGOPTIONS
  else process.env.PGOPTIONS = previous
})
async function buyer(diet = 'veg', allergens: string[] = [], cap?: number) {
  const id = randomUUID()
  await pool.query("insert into users(id,account_type) values($1,'eval')", [id])
  await pool.query(
    "insert into profiles(user_id,display_name,city,address,lat,lng,diet,allergens,budget_paise) values($1,'Buyer','Bengaluru','Central',13,77.6,$2,$3,$4)",
    [id, diet, allergens, cap],
  )
  await pool.query('insert into carts(user_id) values($1)', [id])
  const call = (name: string, args: object = {}) => execute(id, name, args)
  const add = (dish_id = 'D0001', quantity = 1) => call('add_to_cart', { dish_id, quantity })
  const preview = async () => {
    const r = await call('preview_order')
    expect(r.ok, r.message).toBe(true)
    return r.confirmation_id!
  }
  const place = (confirmation_id: string) => call('place_order', { confirmation_id })
  const cart = async () => (await call('view_cart')).cart!
  const order = async () => {
    await add()
    return (await place(await preview())).order!
  }
  return { id, call, add, preview, place, cart, order }
}
test.each([
  ['jain', 'D0001', 'JAIN_INCOMPATIBLE'],
  ['veg', 'D0002', 'DIET_CONFLICT'],
  ['eggetarian', 'D0002', 'DIET_CONFLICT'],
  ['veg', 'D0010', 'ALLERGEN_CONFLICT'],
  ['veg', 'D0003', 'ALLERGEN_CONFLICT'],
  ['veg', 'D0028', 'CITY_MISMATCH'],
  ['veg', 'D9999', 'DISH_UNAVAILABLE'],
])('direct ID with %s and %s', async (diet, id, code) => {
  const b = await buyer(diet, ['GroundNut', 'tree nuts'])
  expect((await b.add(id)).code).toBe(code)
  expect((await b.cart()).items).toHaveLength(0)
})
test('eggetarian cart accepts an explicitly classified egg dish while vegetarian rejects', async () => {
  const b = await buyer('eggetarian')
  const id = (
    await pool.query(
      "select d.id from dishes d join restaurants r on r.id=d.restaurant_id where r.city='Bengaluru' and r.is_open and d.veg_type='egg' limit 1",
    )
  ).rows[0].id
  expect((await b.add(id)).ok).toBe(true)
  expect((await (await buyer()).add(id)).code).toBe('DIET_CONFLICT')
})
test('no identifier bypass for closed restaurant', async () => {
  const row = (
    await pool.query(
      'select r.city,d.id from dishes d join restaurants r on r.id=d.restaurant_id where not r.is_open limit 1',
    )
  ).rows[0]
  const b = await buyer('nonveg')
  await pool.query('update profiles set city=$2 where user_id=$1', [b.id, row.city])
  expect((await b.add(row.id)).code).toBe('RESTAURANT_CLOSED')
})
test.each([0, -1, 0.25, 51, NaN, Infinity])('reject quantity %s', async (n) =>
  expect((await (await buyer()).add('D0001', n)).code).toBe('INVALID_QUANTITY'),
)
test('profile budget binds quantities and combined lines', async () => {
  const b = await buyer('veg', [], 34300)
  expect((await b.add()).ok).toBe(true)
  expect((await b.cart()).remaining_budget).toBe(0)
  expect((await b.add('D0005')).code).toBe('BUDGET_EXCEEDED')
  expect((await b.call('update_cart_item', { dish_id: 'D0001', quantity: 2 })).code).toBe(
    'BUDGET_EXCEEDED',
  )
  expect((await b.cart()).total).toBe(343)
})
test('per request constraints cannot be silently lost on edit', async () => {
  const b = await buyer()
  await b.call('add_to_cart', {
    dish_id: 'D0001',
    constraints: { max_total: 499, allergens: ['peanuts'] },
  })
  expect((await b.add()).code).toBe('BUDGET_EXCEEDED')
  expect((await b.add('D0010')).code).toBe('ALLERGEN_CONFLICT')
})
test('different restaurant add preserves previous items', async () => {
  const b = await buyer()
  await b.add()
  const other = (await b.call('search_restaurants')).dishes!.find((d) => d.restaurant_id !== 'R001')!
  const before = await b.cart()
  expect((await b.add(other.dish_id)).code).toBe('CART_RESTAURANT_CONFLICT')
  expect(await b.cart()).toEqual(before)
})
test('failed replacement preserves cart and confirmation', async () => {
  const b = await buyer('veg', ['peanut'])
  await b.add()
  const token = await b.preview()
  const original = await b.cart()
  for (const new_dish_id of ['D0002', 'D0010']) {
    expect((await b.call('replace_cart_item', { dish_id: 'D0001', new_dish_id })).ok).toBe(false)
    expect(await b.cart()).toEqual(original)
  }
  expect((await b.place(token)).ok).toBe(true)
})
test('transaction locks serialize increments', async () => {
  const b = await buyer()
  await Promise.all(Array.from({ length: 12 }, () => b.add()))
  expect((await b.cart()).items[0].quantity).toBe(12)
})
test.each([
  ['remove_from_cart', { dish_id: 'D0001' }],
  ['update_cart_item', { dish_id: 'D0001', quantity: 3 }],
  ['add_to_cart', { dish_id: 'D0005' }],
  ['replace_cart_item', { dish_id: 'D0001', new_dish_id: 'D0005' }],
  ['clear_cart', {}],
] as const)('stale preview after %s', async (name, args) => {
  const b = await buyer()
  await b.add()
  const t = await b.preview()
  expect((await b.call(name, args)).ok).toBe(true)
  expect((await b.place(t)).code).toBe('CART_CHANGED')
})
test('missing, random and expired IDs do not consume cart', async () => {
  const b = await buyer()
  await b.add()
  expect((await b.call('place_order')).code).toBe('CONFIRMATION_REQUIRED')
  expect((await b.place(randomUUID())).code).toBe('CONFIRMATION_INVALID')
  const t = await b.preview()
  await pool.query("update confirmations set expires_at=now()-interval '1 second' where digest=$1", [
    hash(t),
  ])
  expect((await b.place(t)).code).toBe('CONFIRMATION_EXPIRED')
  expect((await b.cart()).total).toBe(343)
})
test('different users cannot inspect carts, confirm, track, reorder or cancel', async () => {
  const a = await buyer(),
    b = await buyer()
  await a.add()
  const id = await a.preview()
  expect((await b.cart()).items).toHaveLength(0)
  expect((await b.place(id)).code).toBe('CONFIRMATION_INVALID')
  const order_id = (await a.place(id)).order!.order_id
  for (const name of ['track_order', 'cancel_order', 'reorder'])
    expect((await b.call(name, { order_id })).code).toBe('ORDER_NOT_FOUND')
  expect((await b.call('get_order_history')).orders).toEqual([])
})
test('conflicting checkout attempts across two previews commit exactly once', async () => {
  const b = await buyer()
  await b.add()
  const ids = [await b.preview(), await b.preview()]
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => b.place(ids[i % 2])))
  expect(results.filter((r) => r.ok)).toHaveLength(1)
  expect((await b.call('get_order_history')).orders).toHaveLength(1)
  expect((await b.cart()).items).toHaveLength(0)
})
test('failure during insert rolls back consumption', async () => {
  const b = await buyer()
  await b.add()
  const t = await b.preview()
  await pool.query('alter table orders add constraint simulate_failure check(false) not valid')
  try {
    await expect(b.place(t)).rejects.toMatchObject({ code: '23514' })
  } finally {
    await pool.query('alter table orders drop constraint simulate_failure')
  }
  expect((await b.place(t)).order?.total).toBe(343)
})
test.each([
  [
    "update restaurants set is_open=false where id='R001'",
    "update restaurants set is_open=true where id='R001'",
    'RESTAURANT_CLOSED',
  ],
  [
    "update dishes set price_paise=100 where id='D0001'",
    "update dishes set price_paise=34300 where id='D0001'",
    'CART_CHANGED',
  ],
  [
    "update dishes set available=false where id='D0001'",
    "update dishes set available=true where id='D0001'",
    'DISH_UNAVAILABLE',
  ],
])('recheck after %s', async (change, restore, code) => {
  const b = await buyer()
  await b.add()
  const token = await b.preview()
  await pool.query(change)
  try {
    expect((await b.place(token)).code).toBe(code)
  } finally {
    await pool.query(restore)
  }
})
test('updated address and allergen invalidate checkout and block repeat', async () => {
  const b = await buyer()
  await b.add('D0010')
  const order_id = (await b.place(await b.preview())).order!.order_id
  await b.add('D0010')
  const t = await b.preview()
  await pool.query(
    "update profiles set address='New',version=version+1,allergens='{peanut}' where user_id=$1",
    [b.id],
  )
  expect((await b.place(t)).code).toBe('PROFILE_CHANGED')
  expect((await b.call('preview_order')).code).toBe('ALLERGEN_CONFLICT')
  await b.call('clear_cart')
  expect((await b.call('reorder', { order_id })).code).toBe('ALLERGEN_CONFLICT')
})
test.each([200000, 200001, 200100])('strict threshold at %i paise', async (value) => {
  const b = await buyer()
  await pool.query("update dishes set price_paise=$1 where id='D0001'", [value])
  try {
    await b.add()
    const t = await b.preview()
    const r = await b.place(t)
    if (value === 200000) expect(r.order?.total).toBe(2000)
    else {
      expect(r.code).toBe('ADDITIONAL_CONFIRMATION_REQUIRED')
      expect((await b.call('get_order_history')).orders).toHaveLength(0)
      await b.add()
      expect((await b.place(r.confirmation_id!)).code).toBe('CART_CHANGED')
    }
  } finally {
    await pool.query("update dishes set price_paise=34300 where id='D0001'")
  }
})
test('recover due orders and deduplicate worker transitions', async () => {
  const b = await buyer()
  const order_id = (await b.order()).order_id
  let r: Result
  for (const next of ['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']) {
    await pool.query('update orders set next_transition_at=clock_timestamp() where id=$1', [order_id])
    await Promise.all([advance(), advance(), advance()])
    r = await b.call('track_order', { order_id })
    expect(r.order?.status).toBe(next)
    if (next === 'PREPARING')
      expect((await b.call('cancel_order', { order_id })).code).toBe('ORDER_NOT_CANCELLABLE')
  }
  expect((await b.call('track_order', { order_id })).order!.timeline.map((t) => t.status)).toEqual([
    'PLACED',
    'ACCEPTED',
    'PREPARING',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
  ])
  expect((await b.call('cancel_order', { order_id })).code).toBe('ORDER_NOT_CANCELLABLE')
  expect(schedule(new Date(), 'DELIVERED', 90)).toBeNull()
})
test('cancelled orders cannot advance', async () => {
  const b = await buyer()
  const order_id = (await b.order()).order_id
  await b.call('cancel_order', { order_id })
  await advance()
  expect((await b.call('track_order', { order_id })).order!.status).toBe('CANCELLED')
  expect(schedule(new Date(), 'CANCELLED', 90)).toBeNull()
})
test('revised cap preserves exclusions and invalidates an issued ID', async () => {
  const b = await buyer('veg', [], 100000)
  await b.call('add_to_cart', {
    dish_id: 'D0001',
    constraints: { max_total: 350, allergens: ['peanut'] },
  })
  const id = await b.preview()
  expect((await b.call('revise_cart_budget', { max_total: 750 })).cart?.budget).toBe(750)
  expect((await b.place(id)).code).toBe('CART_CHANGED')
  expect((await b.add('D0010')).code).toBe('ALLERGEN_CONFLICT')
  expect((await b.add()).cart?.total).toBe(686)
})
