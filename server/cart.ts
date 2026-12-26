import { isDeepStrictEqual } from 'node:util'
import type { Db } from './db.ts'
import type { Cart, Constraints, Item, Profile, Preview, Result } from '../shared/types.ts'
import {
  budget,
  checkTotal,
  eta,
  hash,
  merge,
  normalize,
  paise,
  reject,
  rupees,
  secret,
  strictest,
  violation,
} from './domain.ts'
import { lockedDishes, restaurant } from './catalogue.ts'
import { history, schedule, record } from './orders.ts'
import { checkGroup } from './group-policy.ts'
import { env } from './config.ts'
type Line = Pick<Item, 'dish_id' | 'quantity'>
type Basket = {
  group_id: string | null
  id: string
  version: number
  constraints: Constraints
  lines: Line[]
}
type Context = { db: Db; user: string; p: Profile & { version: number } }
export type Edit = {
  dish_id?: string
  new_dish_id?: string
  quantity?: number
  constraints?: Constraints
  order_id?: string
}

async function current({ db, user }: Context): Promise<Basket> {
  const cart = (
    await db.query('select id,group_id,version,constraints from carts where user_id=$1 for update', [
      user,
    ])
  ).rows[0]
  const lines = (
    await db.query<Line>('select dish_id,quantity from cart_items where cart_id=$1 order by position', [
      cart.id,
    ])
  ).rows
  return { ...cart, lines }
}
async function save({ db, user }: Context, b: Basket) {
  await db.query('update carts set version=version+1,constraints=$2 where user_id=$1', [
    user,
    b.constraints,
  ])
  await db.query('delete from cart_items where cart_id=$1', [b.id])
  for (const line of b.lines)
    await db.query('insert into cart_items(cart_id,dish_id,quantity) values($1,$2,$3)', [
      b.id,
      line.dish_id,
      line.quantity,
    ])
  b.version++
}
async function summarize({ db, p, user }: Context, b: Basket, strict = true) {
  const rows = await lockedDishes(
    db,
    b.lines.map((l) => l.dish_id),
  )
  const items: Item[] = []
  const warnings = new Set<string>()
  let total = 0,
    minutes = 0
  for (const { dish_id, quantity } of b.lines) {
    const d = rows.find((row) => row.dish_id === dish_id)
    if (!d) reject('DISH_UNAVAILABLE', 'Dish not found.', 404)
    if (d.restaurant_id !== rows[0].restaurant_id)
      reject(
        'CART_RESTAURANT_CONFLICT',
        'Your cart is from another restaurant. Clear it first to switch.',
      )
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50)
      reject('INVALID_QUANTITY', 'Choose 1 to 50 portions per dish.')
    const error = violation(p, d, b.constraints)
    if (error) {
      if (strict) throw error
      warnings.add(error.code)
    }
    minutes = Math.max(minutes, eta(p, d))
    total += quantity * d.price_paise
    items.push({
      dish_id,
      quantity,
      name: d.name,
      unit_price: rupees(d.price_paise),
      line_total: rupees(d.price_paise * quantity),
    })
  }
  let versions: string[] = []
  if (b.group_id && strict) {
    const policy = await checkGroup(db, b.group_id, user, rows[0]?.restaurant_id)
    if (
      policy.quantities.size !== b.lines.length ||
      b.lines.some((l) => policy.quantities.get(l.dish_id) !== l.quantity)
    )
      reject('GROUP_CONFLICT', 'Review the shared cart again.')
    versions = policy.versions
  }
  const cost = checkTotal(p, b.constraints, total)
  if (cost) {
    if (strict) throw cost
    warnings.add(cost.code)
  }
  const cap = budget(p, b.constraints)
  const cart: Cart = {
    cart_id: b.id,
    group_id: b.group_id ?? undefined,
    restaurant: rows.length ? restaurant(rows[0]) : null,
    items,
    version: b.version,
    total: rupees(total),
    budget: cap,
    remaining_budget: cap === null ? null : rupees(paise(cap) - total),
    currency: 'INR',
    eta_minutes: minutes,
    warnings: [...warnings],
    constraints: b.constraints,
  }
  // Use a fixed field order for the constraints, which pass through PostgreSQL JSONB.
  const sorted = Object.entries(b.constraints).sort(([a], [b]) => a.localeCompare(b))
  const snapshot = hash(
    JSON.stringify([
      p.version,
      p.address,
      p.lat,
      p.lng,
      b.id,
      b.version,
      b.group_id,
      versions,
      sorted,
      b.lines.map((l) => [l.dish_id, l.quantity]),
      rows,
      total,
    ]),
  )
  return { cart, snapshot, total }
}
export async function reviseBudget(ctx: Context, maxTotal: number): Promise<Result> {
  const b = await current(ctx)
  if (!b.lines.length) reject('CART_EMPTY', 'Your cart is empty.')
  if (ctx.p.budget !== null && maxTotal > ctx.p.budget)
    reject('BUDGET_EXCEEDED', 'This exceeds your saved ₹' + ctx.p.budget + ' limit.')
  b.constraints.max_total = maxTotal
  const { cart } = await summarize(ctx, b)
  await save(ctx, b)
  return { ok: true, cart: { ...cart, version: b.version } }
}
export async function edit(ctx: Context, name: string, args: Edit): Promise<Result> {
  const b = await current(ctx)
  if (name === 'view_cart') return { ok: true, cart: (await summarize(ctx, b, false)).cart }
  if (b.group_id) {
    if (name !== 'clear_cart') reject('GROUP_LOCKED', 'Reopen your group to edit the shared items.')
    await ctx.db.query("update group_orders set status='OPEN' where id=$1 and host_id=$2", [
      b.group_id,
      ctx.user,
    ])
    await ctx.db.query('update carts set group_id=null where user_id=$1', [ctx.user])
    b.group_id = null
  }
  const index = b.lines.findIndex((l) => l.dish_id === args.dish_id)
  const original = b.lines[index]
  if (name === 'clear_cart') b.lines = []
  else if (name === 'reorder') {
    if (b.lines.length)
      reject('CART_RESTAURANT_CONFLICT', 'Clear the current cart before repeating an order.')
    const order = (await history(ctx.db, ctx.user, args.order_id))[0]
    if (order.status === 'CANCELLED')
      reject('ORDER_CANCELLED', 'Choose an order that was not cancelled.')
    b.lines = order.items.map(({ dish_id, quantity }) => ({ dish_id, quantity }))
  } else if (name === 'add_to_cart') {
    if (original) original.quantity += args.quantity ?? 1
    else b.lines.push({ dish_id: args.dish_id!, quantity: args.quantity ?? 1 })
  } else {
    if (!original) reject('CART_ITEM_NOT_FOUND', 'Choose an item already in your cart.')
    if (name === 'remove_from_cart') b.lines.splice(index, 1)
    else if (name === 'update_cart_item') original.quantity = args.quantity!
    else if (name === 'replace_cart_item') {
      const next = b.lines.find((l) => l.dish_id === args.new_dish_id)
      if (next && next !== original) {
        next.quantity += args.quantity ?? original.quantity
        b.lines.splice(index, 1)
      } else
        b.lines[index] = { dish_id: args.new_dish_id!, quantity: args.quantity ?? original.quantity }
    } else reject('INVALID_INPUT', 'Unknown cart action.', 400)
  }
  b.constraints = b.lines.length ? merge(b.constraints, args.constraints) : {}
  const { cart } = await summarize(ctx, b, name !== 'remove_from_cart')
  await save(ctx, b)
  return { ok: true, cart: { ...cart, version: b.version } }
}
async function challenge(ctx: Context, b: Basket, stage: 1 | 2, priorExpiry?: Date): Promise<Result> {
  if (!b.lines.length) reject('CART_EMPTY', 'Your cart is empty.')
  const { cart, total, snapshot } = await summarize(ctx, b)
  const token = secret()
  const expiry = priorExpiry ?? new Date(Date.now() + env.CONFIRM_SECONDS * 1000)
  const { p, user, db } = ctx
  await db.query(
    `insert into confirmations(digest,user_id,cart_id,cart_version,profile_version,snapshot_hash,total_paise,stage,expires_at)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [hash(token), user, b.id, b.version, p.version, snapshot, total, stage, expiry],
  )
  const preview: Preview = {
    cart,
    address: p.address,
    expires_at: expiry.toISOString(),
    requires_additional_confirmation: total > 200000,
    stage,
    diet: strictest(p.diet, b.constraints.diet),
    allergens: normalize([...p.allergens, ...(b.constraints.allergens ?? [])]),
  }
  const result = { preview, confirmation_id: token }
  if (stage === 2)
    return {
      ok: false,
      code: 'ADDITIONAL_CONFIRMATION_REQUIRED',
      message:
        'Over ₹2,000. Show the total again and obtain a separate second confirmation before submitting the new ID.',
      ...result,
    }
  return { ok: true, ...result }
}
export async function preview(ctx: Context, constraints?: Constraints) {
  const b = await current(ctx)
  if (constraints) {
    const merged = merge(b.constraints, constraints)
    if (!isDeepStrictEqual(b.constraints, merged)) {
      b.constraints = merged
      await summarize(ctx, b)
      await save(ctx, b)
    }
  }
  return challenge(ctx, b, 1)
}
export async function place(ctx: Context, token: string): Promise<Result> {
  if (!token) reject('CONFIRMATION_REQUIRED', 'Preview your cart first.')
  const { user, db, p } = ctx
  const b = await current(ctx)
  const digest = hash(token)
  const c = (
    await db.query('select * from confirmations where user_id=$1 and digest=$2 for update', [
      user,
      digest,
    ])
  ).rows[0]
  if (!c || c.cart_id !== b.id)
    reject('CONFIRMATION_INVALID', 'Preview this cart to get a valid confirmation.')
  if (c.consumed_at) reject('CONFIRMATION_ALREADY_USED', 'This confirmation has already been used.')
  if (c.expires_at.getTime() <= Date.now())
    reject('CONFIRMATION_EXPIRED', 'Preview expired. Review the cart again.')
  if (c.profile_version !== p.version)
    reject('PROFILE_CHANGED', 'Preferences or delivery address changed. Preview again.')
  if (c.cart_version !== b.version) reject('CART_CHANGED', 'Your cart changed. Preview again.')
  const { cart, total, snapshot } = await summarize(ctx, b)
  if (!cart.items.length || snapshot !== c.snapshot_hash || c.total_paise !== total)
    reject('CART_CHANGED', 'The menu or total changed. Preview again.')
  const consumed = await db.query(
    'update confirmations set consumed_at=clock_timestamp() where digest=$1 and consumed_at is null and expires_at>clock_timestamp()',
    [digest],
  )
  if (!consumed.rowCount) reject('CONFIRMATION_EXPIRED', 'Preview expired. Review the cart again.')
  if (total > 200000 && c.stage === 1) return challenge(ctx, b, 2, c.expires_at)
  const start = new Date()
  const duration = env.SIMULATION_SECONDS
  const id = (
    await db.query(
      `insert into orders(user_id,confirmation_digest,restaurant,items,address,total_paise,created_at,estimated_delivery_at,next_transition_at,simulation_seconds)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [
        user,
        digest,
        cart.restaurant,
        JSON.stringify(cart.items),
        p.address,
        total,
        start,
        new Date(start.getTime() + cart.eta_minutes * 60000),
        schedule(start, 'PLACED', duration),
        duration,
      ],
    )
  ).rows[0].id
  await record(db, user, id, 'PLACED', start)
  if (b.group_id) {
    await db.query("update group_orders set status='ORDERED' where id=$1 and host_id=$2", [
      b.group_id,
      user,
    ])
    await db.query('update carts set group_id=null where user_id=$1', [user])
  }
  await save(ctx, { ...b, lines: [], constraints: {} })
  return { ok: true, order: (await history(db, user, id))[0] }
}
