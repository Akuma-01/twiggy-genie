import { randomBytes, createHash } from 'node:crypto'
import { z } from 'zod'
import type { Profile, Constraints, Diet } from '../shared/types.ts'
export const secret = () => randomBytes(32).toString('base64url')
export const hash = (s: string) => createHash('sha256').update(s).digest('hex')
export class Fault extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 409,
  ) {
    super(message)
  }
}
export function reject(code: string, message: string, status?: number): never {
  throw new Fault(code, message, status)
}
export const diet = z.enum(['veg', 'nonveg', 'eggetarian', 'jain'])
export const city = z.enum(['Bengaluru', 'Mumbai', 'Pune', 'Chennai', 'Hyderabad', 'Delhi'])
export const allergens = z.array(z.string().trim().min(1).max(40)).max(30)
export const quantity = z.int().min(1).max(50)
export const money = z
  .number()
  .min(0.01)
  .max(1000000)
  .refine((n) => /^\d+(\.\d{1,2})?$/.test(String(n)), 'Use rupees with at most two decimal places')
export function paise(amount: number) {
  const [whole, fraction = ''] = String(amount).split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}
export const rupees = (n: number) => n / 100
const aliases: Record<string, string[]> = {
  pistachio: ['tree_nut'],
  pistachios: ['tree_nut'],
  soy_bean: ['soy'],
  soy_beans: ['soy'],
  shrimps: ['shellfish'],
  crabs: ['shellfish'],
  moongphali: ['peanut'],
  peanuts: ['peanut'],
  groundnut: ['peanut'],
  groundnuts: ['peanut'],
  moongfali: ['peanut'],
  tree_nuts: ['tree_nut'],
  treenut: ['tree_nut'],
  treenuts: ['tree_nut'],
  nuts: ['tree_nut', 'peanut'],
  nut: ['tree_nut', 'peanut'],
  almonds: ['tree_nut'],
  almond: ['tree_nut'],
  cashew: ['tree_nut'],
  cashews: ['tree_nut'],
  walnut: ['tree_nut'],
  walnuts: ['tree_nut'],
  milk: ['dairy'],
  milk_products: ['dairy'],
  eggs: ['egg'],
  soya: ['soy'],
  soybean: ['soy'],
  soybeans: ['soy'],
  shell_fish: ['shellfish'],
  prawn: ['shellfish'],
  prawns: ['shellfish'],
  shrimp: ['shellfish'],
  crab: ['shellfish'],
  seafood: ['shellfish', 'fish'],
}
export function normalize(values: string[]) {
  return [
    ...new Set(
      values.flatMap((s) => {
        const key = s.toLowerCase().trim().replace(/[ -]+/g, '_')
        return Object.hasOwn(aliases, key) ? aliases[key] : [key]
      }),
    ),
  ].sort()
}
const rank: Diet[] = ['jain', 'veg', 'eggetarian', 'nonveg']
export function strictest(...values: (Diet | undefined)[]) {
  return rank.find((d) => values.includes(d))!
}
const known = new Set(['peanut', 'tree_nut', 'dairy', 'soy', 'shellfish', 'gluten', 'egg'])
export type Row = {
  dish_id: string
  restaurant_id: string
  restaurant_name: string
  city: string
  cuisine: string
  is_open: boolean
  open_hours: string
  restaurant_rating: number
  lat: number
  lng: number
  name: string
  price_paise: number
  veg_type: 'veg' | 'egg' | 'nonveg'
  jain_friendly: boolean
  spice_level: number
  prep_minutes: number
  allergens: string[]
  rating: number
  available: boolean
}
export function eta(p: Profile, d: Row) {
  const rad = Math.PI / 180
  const h =
    Math.sin(((p.lat - d.lat) * rad) / 2) ** 2 +
    Math.cos(p.lat * rad) * Math.cos(d.lat * rad) * Math.sin(((p.lng - d.lng) * rad) / 2) ** 2
  return d.prep_minutes + Math.ceil((12742 * Math.asin(Math.min(1, Math.sqrt(h))) * 60) / 25)
}
export function merge(a: Constraints, b: Constraints = {}): Constraints {
  const result = { ...a, ...b }
  if (b.min_spice !== undefined || b.max_spice !== undefined) {
    result.min_spice = b.min_spice
    result.max_spice = b.max_spice
  }
  if (a.diet || b.diet) result.diet = strictest(a.diet, b.diet)
  result.allergens = normalize([...(a.allergens ?? []), ...(b.allergens ?? [])])
  result.exclude = [...new Set([...(a.exclude ?? []), ...(b.exclude ?? [])])]
  for (const key of ['max_total', 'max_price', 'max_eta_minutes'] as const)
    if (a[key] !== undefined && b[key] !== undefined) result[key] = Math.min(a[key], b[key])
  if (result.exclude.length > 30 || result.allergens.length > 30)
    reject('TOO_MANY_CONSTRAINTS', 'Clear the cart before changing exclusions again.')
  return JSON.parse(JSON.stringify(result))
}
export function budget(p: Profile, c: Constraints) {
  const n = Math.min(p.budget ?? Infinity, c.max_total ?? Infinity)
  return Number.isFinite(n) ? n : null
}
export function violation(p: Profile, d: Row, c: Constraints): Fault | undefined {
  if (d.city !== p.city)
    return new Fault('CITY_MISMATCH', 'This restaurant is outside your delivery city.')
  if (!d.is_open) return new Fault('RESTAURANT_CLOSED', 'This restaurant is closed.')
  if (!d.available) return new Fault('DISH_UNAVAILABLE', 'This dish is unavailable.')
  const restriction = strictest(p.diet, c.diet)
  if (!Array.isArray(d.allergens) || !['veg', 'egg', 'nonveg'].includes(d.veg_type))
    return new Fault('SAFETY_UNKNOWN', 'The menu is missing dietary information.')
  if (restriction === 'jain' && (!d.jain_friendly || d.veg_type !== 'veg'))
    return new Fault('JAIN_INCOMPATIBLE', 'This dish is not marked Jain friendly.')
  if (
    (restriction !== 'nonveg' && d.veg_type === 'nonveg') ||
    (['veg', 'jain'].includes(restriction) && (d.veg_type !== 'veg' || d.allergens.includes('egg')))
  )
    return new Fault('DIET_CONFLICT', 'This dish conflicts with your diet.')
  const blocked = normalize([...p.allergens, ...(c.allergens ?? [])])
  const conflict = blocked.find(
    (item) => d.allergens.includes(item) || (item === 'egg' && d.veg_type === 'egg'),
  )
  if (conflict)
    return new Fault('ALLERGEN_CONFLICT', 'This dish contains a listed allergen (' + conflict + ').')
  if (blocked.some((item) => !known.has(item)))
    return new Fault(
      'ALLERGEN_UNKNOWN',
      'This menu lacks data for one of your allergens. Check with the restaurant directly.',
    )
  if (c.exclude?.some((term) => d.name.toLowerCase().includes(term.toLowerCase())))
    return new Fault('EXCLUDED', 'This dish contains an excluded name.')
  if (d.spice_level < (c.min_spice ?? 0) || d.spice_level > (c.max_spice ?? 5))
    return new Fault('SPICE_CONFLICT', 'Spice level outside your requested range.')
  if (c.max_eta_minutes !== undefined && eta(p, d) > c.max_eta_minutes)
    return new Fault('ETA_EXCEEDED', 'Delivery would take longer than requested.')
  if (c.max_price !== undefined && d.price_paise > paise(c.max_price))
    return new Fault('BUDGET_EXCEEDED', 'This item exceeds your per-dish limit.')
}
export function checkTotal(p: Profile, c: Constraints, total: number) {
  const cap = budget(p, c)
  if (cap !== null && total > paise(cap))
    return new Fault(
      'BUDGET_EXCEEDED',
      '₹' + rupees(total) + ' exceeds your ₹' + cap + ' limit. Try fewer items or a cheaper option.',
    )
}
