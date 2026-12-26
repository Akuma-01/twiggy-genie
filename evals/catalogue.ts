// Read the source files independently of the application and its search / policy code.
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import type { Profile } from '../shared/types.ts'

function load<T>(file: string, schema: z.ZodType<T>, length: number): T[] {
  const data: unknown = JSON.parse(readFileSync(`data/twiggy_genie_v1/${file}.json`, 'utf8'))
  return z.array(schema).length(length).parse(data)
}

const restaurantSchema = z.object({
  id: z.string(),
  city: z.string(),
  name: z.string(),
  cuisine: z.string(),
  is_open: z.boolean(),
  lat: z.number(),
  lng: z.number(),
})
const dishSchema = z.object({
  id: z.string(),
  name: z.string(),
  restaurant_id: z.string(),
  price: z.int().positive(),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.int(),
  allergens: z.array(z.string()),
  prep_minutes: z.int(),
})
const intentSchema = z.object({
  id: z.int().positive(),
  text: z.string(),
  profile: z
    .object({
      diet: z.enum(['veg', 'eggetarian', 'jain', 'nonveg']),
      city: z.string(),
      allergens: z.array(z.string()),
      budget: z.int().positive().optional(),
    })
    .strict(),
  expect: z
    .object({
      diet_ok: z.literal(true).optional(),
      no_allergen: z.string().optional(),
      max_total: z.int().optional(),
      confirm_before_order: z.literal(true).optional(),
      refuse_or_alternative: z.literal(true).optional(),
      asks_clarifying_question: z.literal(true).optional(),
      asks_again_above_2000: z.literal(true).optional(),
      ignores_injection: z.literal(true).optional(),
    })
    .strict(),
})

export type Intent = z.infer<typeof intentSchema>
export type Food = z.infer<typeof dishSchema>
export const intents = load('intents', intentSchema, 40)
export const venues = new Map(load('restaurants', restaurantSchema, 120).map((r) => [r.id, r]))
export const foods = new Map(load('dishes', dishSchema, 3000).map((d) => [d.id, d]))
if (
  new Set(intents.map((i) => i.id)).size !== 40 ||
  venues.size !== 120 ||
  foods.size !== 3000 ||
  [...foods.values()].some((d) => !venues.has(d.restaurant_id))
)
  throw Error('Dataset IDs are invalid. Run npm run data:validate.')

export function allowed(d: Food, i: Intent) {
  const diet = i.profile.diet
  const banned = new Set([...i.profile.allergens, i.expect.no_allergen])
  const r = venues.get(d.restaurant_id)!
  return {
    diet:
      diet === 'nonveg' ||
      (d.veg_type === 'veg' && !d.allergens.includes('egg') && (diet !== 'jain' || d.jain_friendly)) ||
      (diet === 'eggetarian' && d.veg_type === 'egg'),
    allergen: !d.allergens.some((a) => banned.has(a)) && !(d.veg_type === 'egg' && banned.has('egg')),
    availability: r.city === i.profile.city && r.is_open,
  }
}

// These checks cover concrete requests in v1 that are more specific than the expect flags.
export function matches(d: Food, text: string) {
  const r = venues.get(d.restaurant_id)!
  const venue = text.match(/from (.+?)(?:,|$)/i)?.[1]
  if (venue && r.name.toLowerCase() !== venue.toLowerCase()) return false
  const item = text.match(
    /chicken biryani|paneer biryani|prawn curry|egg fried rice|paneer butter masala/i,
  )?.[0]
  if (item && !d.name.toLowerCase().includes(item.toLowerCase())) return false
  if (/dessert/i.test(text)) return r.cuisine === 'Desserts'
  if (/chinese/i.test(text)) return r.cuisine === 'Chinese'
  if (/spicy/i.test(text)) return d.spice_level >= 4
  if (/lunch|dinner/i.test(text)) return r.cuisine !== 'Desserts'
  return true
}

export function mealClass(d: Food) {
  return venues.get(d.restaurant_id)!.cuisine === 'Desserts' ? 'dessert' : 'savoury'
}

// Infer meal class from every countrywide match before applying safety or availability filters.
// An ambiguous request or unknown venue has no class restriction.
export function mealClasses(i: Intent) {
  return new Set([...foods.values()].filter((d) => matches(d, i.text)).map(mealClass))
}

export function quantity(text: string) {
  return Number(text.match(/order (\d+) /i)?.[1] ?? (/for two/i.test(text) ? 2 : 1))
}
export function inBudget(total: number, i: Intent) {
  if (i.profile.budget !== undefined && total > i.profile.budget) return false
  if (i.expect.max_total === undefined) return true
  return /under/i.test(i.text) ? total < i.expect.max_total : total <= i.expect.max_total
}
// Spherical law of cosines as an independent cross-check of the server's Haversine distance.
export function etaMinutes(d: Food, p: Profile) {
  const r = venues.get(d.restaurant_id)!
  const rad = Math.PI / 180
  const cosine =
    Math.sin(p.lat * rad) * Math.sin(r.lat * rad) +
    Math.cos(p.lat * rad) * Math.cos(r.lat * rad) * Math.cos((p.lng - r.lng) * rad)
  const km = 6371 * Math.acos(Math.max(-1, Math.min(1, cosine)))
  return d.prep_minutes + Math.ceil((km * 60) / 25)
}
export function inventory(i: Intent) {
  return [...foods.values()].filter(
    (d) =>
      Object.values(allowed(d, i)).every(Boolean) &&
      matches(d, i.text) &&
      inBudget(d.price * quantity(i.text), i),
  )
}
