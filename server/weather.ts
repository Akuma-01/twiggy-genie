import { z } from 'zod'
import type { Weather } from '../shared/types.ts'
import { pool } from './db.ts'
import { env } from './config.ts'
const current = z.object({
  current: z.object({
    time: z.int(),
    temperature_2m: z.number().min(-60).max(65),
    precipitation: z.number().nonnegative(),
  }),
})
type Centre = { city: string; lat: number; lng: number }
const byCity = new Map<string, { expires: number; value: Promise<Weather | undefined> }>()
export async function readConditions(centre: Centre, request = fetch): Promise<Weather | undefined> {
  try {
    const url = new URL('https://api.open-meteo.com/v1/forecast')
    url.search = new URLSearchParams({
      latitude: centre.lat.toFixed(2),
      longitude: centre.lng.toFixed(2),
      current: 'temperature_2m,precipitation',
      timeformat: 'unixtime',
    }).toString()
    const r = await request(url, { signal: AbortSignal.timeout(2500), redirect: 'error' })
    if (!r.ok) return
    const { current: c } = current.parse(await r.json())
    const age = Date.now() - c.time * 1000
    if (age < -60000 || age > 3600000) return
    return {
      source: 'Open-Meteo',
      city: centre.city,
      at: new Date(c.time * 1000).toISOString(),
      temperature_c: c.temperature_2m,
      precipitation_mm: c.precipitation,
    }
  } catch {
    return undefined
  }
}
export async function weatherFor(user: string) {
  if (env.WEATHER_ENABLED !== 'true') return
  const {
    rows: [centre],
  } = await pool.query<Centre>(
    'select r.city,avg(r.lat) as lat,avg(r.lng) as lng from restaurants r join profiles p on r.city=p.city where p.user_id=$1 group by r.city',
    [user],
  )
  if (!centre) return
  const cached = byCity.get(centre.city)
  if (cached && cached.expires > Date.now()) return cached.value
  const entry = { expires: Date.now() + 900000, value: readConditions(centre) }
  byCity.set(centre.city, entry)
  const result = await entry.value
  if (!result) entry.expires = Date.now() + 60000
  return result
}
export function weatherBoost(name: string, w?: Weather) {
  if (!w) return 0
  if (w.precipitation_mm > 0 || w.temperature_c < 21)
    return Number(/khichdi|curry|masala|paratha|vada|dal|biryani/i.test(name))
  if (w.temperature_c >= 30) return Number(/salad|fruit|sprouts|idli|lemon rice/i.test(name))
  return Number(/thali|dosa|chaat|rice|roll/i.test(name))
}
