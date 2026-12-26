import type { Dish, Filters, Profile, Result } from '../shared/types.ts'
import { stricterDiet } from './language.ts'
import { paise } from '../server/domain.ts'

export type Call = (name: string, args: Record<string, unknown>) => Promise<Result>

// Model suggestions can refine a search. They never replace the locally
// extracted hard limits, supply a tool identifier, or authorize a mutation.
export function refine(local: Filters, hint: Filters | undefined, hasSubject: boolean): Filters {
  if (!hint) return local
  const f = { ...local }
  if (!hasSubject && !f.query && !f.cuisine && !f.restaurant_id) {
    f.query = hint.query
    f.cuisine = hint.cuisine
  }
  if (hint.diet) f.diet = stricterDiet(f.diet, hint.diet)
  if (hint.allergens) f.allergens = [...new Set([...(f.allergens ?? []), ...hint.allergens])]
  f.sort ??= hint.sort
  f.meal ??= hint.meal
  f.min_spice ??= hint.min_spice
  f.max_spice ??= hint.max_spice
  f.max_total ??= hint.max_total
  f.max_eta_minutes ??= hint.max_eta_minutes
  return f
}

function priceLimit(n: number) {
  return paise(n) % 100 === 99 ? 'under ₹' + Math.ceil(n) : 'up to ₹' + n
}

export function describe(f: Filters, profile: Profile) {
  const phrases: string[] = []
  const diet = stricterDiet(f.diet, profile.diet)
  if (diet !== 'nonveg')
    phrases.push(diet === 'jain' ? 'Jain' : diet === 'veg' ? 'vegetarian' : 'veg or egg')
  if (f.min_spice != null) phrases.push('spice ' + f.min_spice + '/5 or higher')
  if (f.max_spice != null) phrases.push('spice up to ' + f.max_spice + '/5')
  if (f.max_total != null) phrases.push(priceLimit(f.max_total) + ' total')
  if (f.max_price != null) phrases.push(priceLimit(f.max_price) + ' each')
  if (f.max_eta_minutes != null) phrases.push('within ' + f.max_eta_minutes + ' min')
  const excluded = [...new Set([...profile.allergens, ...(f.allergens ?? [])])]
  if (excluded.length) phrases.push('no listed ' + excluded.map((a) => a.replace('_', ' ')).join(' or '))
  return phrases.join(', ')
}

export function availabilityMessage(f: Filters, profile: Profile, count: number) {
  const subject = f.query || f.cuisine || f.restaurant_id || 'your request'
  const budget = Math.min(f.max_total ?? Infinity, profile.budget ?? Infinity)
  const spending = Number.isFinite(budget) ? ' for ' + priceLimit(budget) + ' total' : ''
  const size = count > 1 ? count + ' × ' : ''
  const base = 'I couldn’t find a match for ' + size + subject + ' in ' + profile.city + spending + '.'
  const exclusions = [...profile.allergens, ...(f.allergens ?? [])]
  const allergy = exclusions.length
    ? ' I kept the ' +
      [...new Set(exclusions)].map((a) => a.replace('_', ' ')).join(' and ') +
      ' exclusions.'
    : ''
  const group = count > 1 ? ' Orders above ₹2,000 require a second confirmation.' : ''
  return base + allergy + group
}

export function select(matches: Dish[], f: Filters, s: string) {
  const isLight = /\b(?:light|halka|halki)\b/.test(s)
  const eligible = matches.filter((d) => d.eligible)
  if (isLight && !f.sort) {
    // Only a preference among eligible results. The dataset has no calories.
    const weight = (d: Dish) => Number(/salad|idli|sprouts|khichdi|fruit|upma/i.test(d.name))
    eligible.sort((a, b) => weight(b) - weight(a))
  }
  const distinct = new Set<string>()
  const picks: Dish[] = []
  for (const dish of eligible) {
    const name = dish.name.split(' (')[0]
    if (distinct.has(name)) continue
    distinct.add(name)
    picks.push(dish)
    if (picks.length === 3) break
  }
  if (picks.length < 3) {
    for (const dish of eligible) {
      if (!picks.includes(dish)) picks.push(dish)
      if (picks.length === 3) break
    }
  }
  return picks
}

export function findReference(s: string, options: Dish[], position?: number) {
  if (position !== undefined) return options[position]
  const [first] = options
  if (!first) return
  if (/\b(?:cheap(?:er|est)|sasta|sasti) (?:one|option|wala|dish)\b/.test(s))
    return options.reduce((a, b) => (a.price <= b.price ? a : b))
  if (/\b(?:hottest|spiciest) (?:one|option|dish)\b/.test(s))
    return options.reduce((a, b) => (a.spice_level >= b.spice_level ? a : b))
  if (/\b(?:fastest|quickest) (?:one|option|dish)\b/.test(s))
    return options.reduce((a, b) => (a.eta_minutes <= b.eta_minutes ? a : b))
  if (/\b(?:last|final) (?:one|option|dish)\b/.test(s)) return options.at(-1)
  if (/\b(?:this|that|it|that one|same one)\b/.test(s) && options.length === 1) return first
}

export async function discover(
  call: Call,
  f: Filters,
  s: string,
  count: number,
  dish?: string,
  savoury = false,
) {
  const result = await call('search_restaurants', { ...f, quantity: count })
  // Commerce queries also match a restaurant or cuisine name. For explicit
  // dish requests keep only dishes which actually match that name.
  const matches = (result.dishes ?? []).filter(
    (d) => (!savoury || d.cuisine !== 'Desserts') && (!dish || d.name.toLowerCase().includes(dish)),
  )
  return { result, dishes: select(matches, f, s) }
}
