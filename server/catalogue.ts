import type { Db } from './db.ts'
import { checkTotal, eta, paise, reject, rupees, violation, type Row } from './domain.ts'
import { weatherBoost } from './weather.ts'
import type { Weather, Dish, Filters, Match, Profile, Restaurant, Result } from '../shared/types.ts'
const joined = `select d.id dish_id,d.name,d.restaurant_id,d.veg_type,d.jain_friendly,d.spice_level,d.allergens,d.available,d.price_paise,d.rating,d.prep_minutes,
 r.name restaurant_name,r.city,r.cuisine,r.rating restaurant_rating,r.is_open,r.open_hours,r.lat,r.lng
 from dishes d join restaurants r on r.id=d.restaurant_id`
export const lockedDishes = async (db: Db, ids: string[]) =>
  (await db.query<Row>(joined + ' where d.id=any($1) order by d.id for share of r,d', [ids])).rows
export function restaurant(d: Row): Restaurant {
  return {
    restaurant_id: d.restaurant_id,
    name: d.restaurant_name,
    city: d.city,
    cuisine: d.cuisine,
    rating: d.restaurant_rating,
    is_open: d.is_open,
    open_hours: d.open_hours,
  }
}
function dish(d: Row, p: Profile, warnings: string[]): Dish {
  const {
    dish_id,
    name,
    restaurant_id,
    restaurant_name,
    cuisine,
    rating,
    veg_type,
    jain_friendly,
    allergens,
    spice_level,
    prep_minutes,
  } = d
  return {
    dish_id,
    name,
    restaurant_id,
    restaurant_name,
    cuisine,
    rating,
    veg_type,
    jain_friendly,
    allergens,
    spice_level,
    prep_minutes,
    price: rupees(d.price_paise),
    eta_minutes: eta(p, d),
    available: d.available && d.is_open,
    eligible: warnings.length === 0,
    warnings,
  }
}
function preference(d: Dish, meal: Filters['meal']) {
  if (meal === 'breakfast') return Number(/idli|upma|dosa|paratha|medu vada|sprouts/i.test(d.name))
  if (meal === 'snack') return Number(['Street Food', 'Desserts'].includes(d.cuisine))
  if (meal === 'late') return Number(d.eta_minutes < 30)
  return 0
}
export async function search(
  db: Db,
  p: Profile,
  f: Filters,
  menu = false,
  weather?: Weather,
): Promise<Result> {
  if (f.city && p.city !== f.city)
    reject('CITY_MISMATCH', 'Change your delivery city in your profile first.')
  const rows = (
    await db.query<Row>(
      joined +
        ` where r.city=$1 and ($2::text is null or r.id=$2) and ($3::boolean or r.is_open) order by d.id`,
      [p.city, f.restaurant_id, menu],
    )
  ).rows
  if (menu && !rows.length) reject('RESTAURANT_NOT_FOUND', 'Restaurant unavailable in this city.', 404)
  const menuOnly =
    menu && Object.keys(f).every((k) => ['restaurant_id', 'limit', 'sort', 'city'].includes(k))
  const byId = new Map(rows.map((d) => [d.restaurant_id, restaurant(d)]))
  const dishes: Dish[] = []
  const q = f.query?.trim().toLowerCase()
  for (const row of rows) {
    if (
      q &&
      ![row.name, row.restaurant_name, row.cuisine, row.dish_id].some((s) => s.toLowerCase().includes(q))
    )
      continue
    if (f.cuisine && !row.cuisine.toLowerCase().includes(f.cuisine.toLowerCase())) continue
    if (f.min_rating !== undefined && row.restaurant_rating < f.min_rating) continue
    if (f.min_dish_rating !== undefined && row.rating < f.min_dish_rating) continue
    if (f.spice_level !== undefined && row.spice_level !== f.spice_level) continue
    if (f.min_price !== undefined && row.price_paise < paise(f.min_price)) continue
    if ((f.meal === 'lunch' || f.meal === 'dinner') && row.cuisine === 'Desserts' && !q && !f.cuisine)
      continue
    const fail = violation(p, row, f) ?? checkTotal(p, f, row.price_paise * (f.quantity ?? 1))
    if (fail && !menuOnly) continue
    dishes.push(dish(row, p, fail ? [fail.code] : []))
  }
  const score = (d: Dish) =>
    weatherBoost(d.name, weather) +
    preference(d, f.meal) +
    Number(d.name.toLowerCase() === q) +
    3 * Number(Boolean(q && d.name.toLowerCase().includes(q))) +
    0.5 * d.rating +
    0.3 * byId.get(d.restaurant_id)!.rating -
    0.008 * d.eta_minutes -
    0.0006 * d.price
  dishes.sort((a, b) => {
    const primary =
      f.sort === 'price'
        ? a.price - b.price
        : f.sort === 'rating'
          ? b.rating - a.rating
          : f.sort === 'eta'
            ? a.eta_minutes - b.eta_minutes
            : score(b) - score(a)
    return Number(b.eligible) - Number(a.eligible) || primary || a.dish_id.localeCompare(b.dish_id)
  })
  if (menu) return { ok: true, restaurant: restaurant(rows[0]), dishes: dishes.slice(0, f.limit ?? 25) }
  const matches = new Map<string, Match>()
  for (const d of dishes) {
    const id = d.restaurant_id
    if (!matches.has(id))
      matches.set(id, { ...byId.get(id)!, matching_dishes: [], eta_minutes: d.eta_minutes })
    const r = matches.get(id)!
    if (r.matching_dishes.length < 3) r.matching_dishes.push(d)
  }
  return {
    ok: true,
    weather,
    restaurants: [...matches.values()].slice(0, f.limit ?? 10),
    dishes: dishes.slice(0, f.limit ?? 15),
  }
}
