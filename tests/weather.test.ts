import { test, expect } from 'vitest'
import { readConditions, weatherBoost } from '../server/weather.ts'
import { interpret } from '../agent/language.ts'
const centre = { city: 'Bengaluru', lat: 12.972, lng: 77.588 }
test('only explicit weather requests trigger a lookup', () => {
  const f = interpret('recommend food for the weather').filters
  expect(f.weather).toBe(true)
  expect(interpret('make it hotter', f).filters.weather).toBeUndefined()
})
test('weather lookup uses rounded city coordinates, with bounded ranking', async () => {
  const w = await readConditions(centre, async (url) => {
    expect(String(url)).toContain('latitude=12.97&longitude=77.59')
    return Response.json({
      current: { time: Math.floor(Date.now() / 1000), temperature_2m: 18, precipitation: 0.1 },
    })
  })
  expect(w?.source).toBe('Open-Meteo')
  expect(weatherBoost('Dal Makhani', w)).toBeGreaterThan(weatherBoost('Fruit Custard', w))
})
test('stale or absent weather yields no ranking bonus', async () => {
  const w = await readConditions(centre, async () =>
    Response.json({ current: { time: 1, temperature_2m: 18, precipitation: 1 } }),
  )
  expect(w).toBeUndefined()
  expect(
    await readConditions(centre, async () => {
      throw Error('timeout')
    }),
  ).toBeUndefined()
  expect(weatherBoost('Dal Makhani')).toBe(0)
})
