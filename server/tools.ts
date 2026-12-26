import { z } from 'zod'
import { allergens, city, diet, money, quantity, Fault, reject } from './domain.ts'
import { tx } from './db.ts'
import { profile } from './auth.ts'
import { weatherFor } from './weather.ts'
import { search } from './catalogue.ts'
import { edit, place, preview, reviseBudget } from './cart.ts'
import { history, cancel } from './orders.ts'
import type { Result } from '../shared/types.ts'
import { log } from './config.ts'

const spice = z.int().min(0).max(5)
const rating = z.number().min(0).max(5)
const text = z.string().trim().min(1).max(150)
export const dishId = z.string().regex(/^D\d{4}$/)
const rid = z.string().regex(/^R\d{3}$/)
const order_id = z.uuid()
const constraints = z
  .strictObject({
    diet,
    allergens,
    max_total: money.describe('Inclusive whole cart limit in INR'),
    max_price: money.describe('Maximum single item price in INR'),
    max_eta_minutes: z.int().min(1).max(1440),
    min_spice: spice,
    max_spice: spice,
    exclude: z.array(text).max(30).describe('Case insensitive dish name exclusions'),
  })
  .partial()
const filters = constraints
  .extend({
    query: text,
    cuisine: text,
    city,
    restaurant_id: rid,
    min_price: money.or(z.literal(0)),
    min_rating: rating.describe('Restaurant rating'),
    min_dish_rating: rating,
    spice_level: spice,
    sort: z.enum(['price', 'rating', 'eta', 'recommended']),
    meal: z.enum(['breakfast', 'lunch', 'snack', 'dinner', 'late']),
    limit: z.int().min(1).max(50),
    quantity,
  })
  .partial()
const extra = { constraints: constraints.optional() }
const empty = z.strictObject({})
const adding = { dish_id: dishId, quantity: quantity.optional(), ...extra }
const restaurant = z.object({
  restaurant_id: rid,
  name: z.string(),
  city,
  cuisine: z.string(),
  rating,
  is_open: z.boolean(),
  open_hours: z.string(),
})
const dish = z.object({
  dish_id: dishId,
  name: z.string(),
  restaurant_id: rid,
  restaurant_name: z.string(),
  cuisine: z.string(),
  rating,
  price: money,
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: spice,
  allergens,
  prep_minutes: z.int(),
  eta_minutes: z.int(),
  available: z.boolean(),
  eligible: z.boolean(),
  warnings: z.string().array(),
})
const items = z
  .object({ dish_id: dishId, name: z.string(), quantity, unit_price: money, line_total: money })
  .array()
const cart = z.object({
  cart_id: z.uuid(),
  group_id: z.uuid().optional(),
  restaurant: restaurant.nullable(),
  items,
  total: z.number(),
  currency: z.literal('INR'),
  budget: money.nullable(),
  remaining_budget: z.number().nullable(),
  version: z.int(),
  warnings: z.string().array(),
  eta_minutes: z.int(),
  constraints,
})
const summary = z.object({
  cart,
  address: z.string(),
  expires_at: z.string(),
  requires_additional_confirmation: z.boolean(),
  stage: z.union([z.literal(1), z.literal(2)]),
  diet,
  allergens,
})
const status = z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'])
const order = z.object({
  order_id,
  restaurant,
  items,
  total: money,
  address: z.string(),
  status,
  timeline: z.object({ status, at: z.string() }).array(),
  created_at: z.string(),
  estimated_delivery_at: z.string(),
  cancellable: z.boolean(),
})
const challenge = { confirmation_id: z.string(), preview: summary }
const define = (
  description: string,
  inputSchema: z.ZodObject,
  out: z.ZodRawShape,
  readOnlyHint = false,
) => ({
  description,
  inputSchema,
  outputSchema: z.object({
    ok: z.boolean(),
    code: z.string().optional(),
    message: z.string().optional(),
    ...z.object(out).partial().shape,
  }),
  annotations: { readOnlyHint, destructiveHint: !readOnlyHint, openWorldHint: false },
})
export const tools = {
  search_restaurants: define(
    'Search open local restaurants and eligible dishes. Combine filters per dish. Prices and limits in rupees. Pass the same constraints on add and preview.',
    filters.extend({
      weather: z
        .boolean()
        .optional()
        .describe('Use optional Open-Meteo city weather for ranking, if enabled'),
    }),
    {
      weather: z.object({
        source: z.literal('Open-Meteo'),
        city,
        at: z.string(),
        temperature_c: z.number(),
        precipitation_mm: z.number(),
      }),
      restaurants: restaurant.extend({ matching_dishes: dish.array(), eta_minutes: z.int() }).array(),
      dishes: dish.array(),
    },
    true,
  ),
  get_menu: define(
    'Read a local restaurant menu. Check eligible and warnings. With filters only matching eligible dishes are shown.',
    filters.extend({ restaurant_id: rid }),
    { restaurant, dishes: dish.array() },
    true,
  ),
  add_to_cart: define(
    'Add quantity (default 1) to your cart at current menu price. Use constraints for explicit requests such as max_total or allergens.',
    z.strictObject(adding),
    { cart },
  ),
  view_cart: define(
    'Read your current cart, rupee total, remaining budget and policy warnings.',
    empty,
    { cart },
    true,
  ),
  update_cart_item: define(
    'Set the exact quantity of an existing item.',
    z.strictObject({ ...adding, quantity }),
    { cart },
  ),
  replace_cart_item: define(
    'Atomically swap dish_id for new_dish_id, retaining quantity by default.',
    z.strictObject({ ...adding, new_dish_id: dishId }),
    { cart },
  ),
  remove_from_cart: define('Remove one entire cart line.', z.strictObject({ dish_id: dishId }), {
    cart,
  }),
  clear_cart: define('Remove all items only when explicitly requested.', empty, { cart }),
  revise_cart_budget: define(
    'Set a new whole-cart INR limit only on explicit user request. Cannot exceed the saved budget. Requires a new preview.',
    z.strictObject({ max_total: money }),
    { cart },
  ),
  preview_order: define(
    'Review this cart in INR, binding constraints and returning a short-lived confirmation_id. Show full preview and await explicit consent.',
    z.strictObject(extra),
    challenge,
  ),
  place_order: define(
    'Only after explicit consent submit the preview confirmation_id. ADDITIONAL_CONFIRMATION_REQUIRED returns a second ID above ₹2000. Show the preview again and wait for a second user action.',
    z.strictObject({ confirmation_id: z.string().min(1).max(256) }),
    { ...challenge, order },
  ),
  track_order: define(
    'Read your order timeline, ETA and cancellation eligibility.',
    z.strictObject({ order_id }),
    { order },
    true,
  ),
  cancel_order: define(
    'Cancel your PLACED or ACCEPTED order on explicit request.',
    z.strictObject({ order_id, reason: text.optional() }),
    { order },
  ),
  get_order_history: define(
    'Get your latest 50 orders, newest first.',
    empty,
    { orders: order.array() },
    true,
  ),
  reorder: define(
    'Copy a past order into an empty cart after checking current prices and eligibility. Requires a fresh preview to order.',
    z.strictObject({ order_id, ...extra }),
    { cart },
  ),
  get_profile: define(
    'Read delivery and dietary preferences and the default INR budget.',
    empty,
    {
      profile: z.object({
        display_name: z.string(),
        city,
        address: z.string(),
        lat: z.number(),
        lng: z.number(),
        diet,
        allergens,
        budget: money.nullable(),
        account_type: z.enum(['guest', 'user', 'eval']),
      }),
    },
    true,
  ),
}
export type Name = keyof typeof tools
export const hasTool = (name: string): name is Name => Object.hasOwn(tools, name)
export async function execute(user: string, name: string, raw: unknown, id?: string): Promise<Result> {
  if (!hasTool(name)) reject('UNKNOWN_TOOL', 'Unknown tool.', 404)
  const spec = tools[name]
  const validated = spec.inputSchema.safeParse(raw)
  if (!validated.success) {
    const field = validated.error.issues[0]?.path[0]
    const code =
      field === 'quantity'
        ? 'INVALID_QUANTITY'
        : field === 'confirmation_id'
          ? 'CONFIRMATION_REQUIRED'
          : 'INVALID_INPUT'
    return { ok: false, code, message: 'Check the tool parameters.' }
  }
  const start = performance.now()
  const args = validated.data as z.infer<typeof filters> & {
    dish_id?: string
    new_dish_id?: string
    order_id: string
    reason?: string
    confirmation_id: string
    constraints?: z.infer<typeof constraints>
  }
  try {
    const weather =
      name === 'search_restaurants' && validated.data.weather === true
        ? await weatherFor(user)
        : undefined
    const result = await tx(async (db) => {
      const p = await profile(db, user, !spec.annotations.readOnlyHint || name === 'view_cart')
      const ctx = { db, user, p }
      const perform = async (): Promise<Result> => {
        switch (name) {
          case 'search_restaurants':
          case 'get_menu':
            return search(
              db,
              p,
              args,
              name === 'get_menu',
              weather?.city === p.city ? weather : undefined,
            )
          case 'revise_cart_budget':
            return reviseBudget(ctx, args.max_total!)
          case 'preview_order':
            return preview(ctx, args.constraints)
          case 'place_order':
            return place(ctx, args.confirmation_id)
          case 'track_order':
            return { ok: true, order: (await history(db, user, args.order_id))[0] }
          case 'cancel_order':
            return { ok: true, order: await cancel(db, user, args.order_id, args.reason) }
          case 'get_order_history':
            return { ok: true, orders: await history(db, user) }
          case 'get_profile':
            return { ok: true, profile: p }
          default:
            return edit(ctx, name, args)
        }
      }
      const r = await perform()
      spec.outputSchema.parse(r)
      return r
    })
    log.info(
      {
        id,
        tool: name,
        ok: result.ok,
        code: result.code,
        duration_ms: Math.round(performance.now() - start),
      },
      'tool',
    )
    return result
  } catch (err) {
    if (!(err instanceof Fault)) throw err
    log.info(
      { id, tool: name, code: err.code, ok: false, duration_ms: Math.round(performance.now() - start) },
      'tool',
    )
    return { ok: false, code: err.code, message: err.message }
  }
}
