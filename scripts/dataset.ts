import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { deepStrictEqual, equal, ok } from 'node:assert/strict'
import { parse } from 'csv-parse/sync'
import { unzipSync } from 'fflate'
import { z } from 'zod'

const dir = 'data/twiggy_genie_v1/'
const url = 'https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip'
const checksum = 'c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f'
const city = z.enum(['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'])
const allergen = z.enum(['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'])
const rid = z.string().regex(/^R\d{3}$/)
const rating = z.number().min(0).max(5)
const restaurant = z.strictObject({
  id: rid,
  name: z.string().min(1),
  city,
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating,
  open_hours: z.string().regex(/^\d\d:\d\d-\d\d:\d\d$/),
  is_open: z.boolean(),
  price_band: z.int().min(1).max(4),
})
const dish = z.strictObject({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: rid,
  name: z.string().min(1),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.int().min(0).max(5),
  allergens: z.array(allergen),
  price: z.int().positive(),
  prep_minutes: z.int().positive(),
  rating,
})
async function download() {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) })
  if (!response.ok) throw Error('Download failed: ' + response.status)
  const bytes = await response.bytes()
  equal(
    createHash('sha256').update(bytes).digest('hex'),
    checksum,
    'Unexpected archive. Review dataset before importing.',
  )
  await mkdir(dir, { recursive: true })
  const files = unzipSync(bytes)
  for (const file of [
    'README.md',
    'dishes.json',
    'restaurants.json',
    'intents.json',
    'dishes.csv',
    'restaurants.csv',
  ]) {
    await writeFile(dir + file, files['twiggy_genie_v1/' + file])
  }
}
async function validateCsv(name: string, rows: Record<string, unknown>[]) {
  const csv = parse<Record<string, string>>(await readFile(dir + name + '.csv'), { columns: true })
  equal(csv.length, rows.length)
  rows.forEach((r, i) => {
    const candidate = Object.fromEntries(
      Object.entries(r).map(([k, v]) => [
        k,
        Array.isArray(v) ? v.join(';') : typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v),
      ]),
    )
    for (const [key, value] of Object.entries(r))
      if (typeof value === 'number') {
        ok(csv[i][key].length && Number(csv[i][key]) === value)
        csv[i][key] = String(value)
      }
    deepStrictEqual(csv[i], candidate)
  })
}
const json = async (file: string) => JSON.parse(await readFile(dir + file + '.json', 'utf8'))
async function validate() {
  const restaurants = restaurant
    .array()
    .length(120)
    .parse(await json('restaurants'))
  const dishes = dish
    .array()
    .length(3000)
    .parse(await json('dishes'))
  const intents = z
    .strictObject({
      id: z.int(),
      profile: z.strictObject({
        city,
        diet: z.enum(['veg', 'nonveg', 'jain', 'eggetarian']),
        allergens: allergen.array(),
        budget: z.int().optional(),
      }),
      text: z.string().min(1),
      expect: z.record(z.string(), z.union([z.boolean(), z.string(), z.number()])),
    })
    .array()
    .length(40)
    .parse(await json('intents'))
  for (const data of [restaurants, dishes, intents])
    equal(new Set(data.map((row) => row.id)).size, data.length)
  for (const cityName of city.options) equal(restaurants.filter((r) => r.city === cityName).length, 20)
  for (const r of restaurants) equal(dishes.filter((d) => d.restaurant_id === r.id).length, 25)
  for (const d of dishes) ok(!d.jain_friendly || d.veg_type === 'veg')
  await validateCsv('restaurants', restaurants)
  await validateCsv('dishes', dishes)
  console.log('Validated JSON, CSV, unique keys and relationships', {
    restaurants: restaurants.length,
    dishes: dishes.length,
    intents: intents.length,
    closed: restaurants.filter((r) => !r.is_open).length,
    zeroSpice: dishes.filter((d) => d.spice_level === 0).length,
  })
  return { restaurants, dishes }
}

const action = process.argv[2]
if (action === 'download') await download()
const data = await validate()
if (action === 'seed') {
  const { pool, tx } = await import('../server/db.ts')
  try {
    await tx(async (db) => {
      await db.query("select pg_advisory_xact_lock(hashtext('twiggy:seed'))")
      for (const table of ['restaurants', 'dishes'] as const) {
        const rows =
          table === 'restaurants'
            ? data.restaurants
            : data.dishes.map(({ price, ...row }) => ({ ...row, price_paise: price * 100 }))
        // Column names come only from strict schemas above, never arbitrary JSON keys.
        const keys = Object.keys(rows[0]).sort()
        const columns = keys.join(',')
        const update = keys
          .filter((k) => k !== 'id')
          .map((k) => k + '=excluded.' + k)
          .join(',')
        await db.query(
          'insert into ' +
            table +
            ' (' +
            columns +
            ') select ' +
            columns +
            ' from jsonb_populate_recordset(null::' +
            table +
            ',$1) on conflict (id) do update set ' +
            update,
          [JSON.stringify(rows)],
        )
        equal((await db.query('select count(*)::int as n from ' + table)).rows[0].n, rows.length)
      }
    })
  } finally {
    await pool.end()
  }
  console.log('Catalogue committed')
}
