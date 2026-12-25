import { expect, test } from 'vitest'
import { checkTotal, eta, merge, normalize, paise, violation, type Row } from '../server/domain.ts'
import type { Profile } from '../shared/types.ts'
const p: Profile = {
  display_name: 'Test',
  city: 'Delhi',
  address: 'Delhi',
  lat: 28,
  lng: 77,
  diet: 'veg',
  allergens: [],
  budget: 300,
  account_type: 'guest',
}
const item: Row = {
  restaurant_id: 'R001',
  dish_id: 'D0001',
  restaurant_name: 'Cafe',
  city: 'Delhi',
  lat: 28,
  lng: 77,
  restaurant_rating: 4,
  is_open: true,
  open_hours: '10:00-23:00',
  rating: 4,
  price_paise: 30000,
  spice_level: 3,
  veg_type: 'veg',
  cuisine: 'Test',
  name: 'Meal',
  allergens: [],
  prep_minutes: 20,
  jain_friendly: false,
  available: true,
}
test.each([
  ['veg', 'egg', 'DIET_CONFLICT'],
  ['veg', 'nonveg', 'DIET_CONFLICT'],
  ['veg', 'veg', undefined],
  ['jain', 'veg', 'JAIN_INCOMPATIBLE'],
  ['eggetarian', 'nonveg', 'DIET_CONFLICT'],
  ['eggetarian', 'egg', undefined],
  ['nonveg', 'egg', undefined],
] as const)('%s with %s', (diet, veg_type, code) =>
  expect(violation({ ...p, diet }, { ...item, veg_type }, { diet: 'nonveg' })?.code).toBe(code),
)
test.each([
  [' peanuts ', 'peanut'],
  ['GROUNDNUTS', 'peanut'],
  ['tree nuts', 'tree_nut'],
  ['Eggs', 'egg'],
  ['soya', 'soy'],
  ['Milk', 'dairy'],
  ['shrimp', 'shellfish'],
])('normalizes %s', (a, b) => {
  expect(
    violation({ ...p, diet: 'nonveg', allergens: [a] }, { ...item, allergens: ['gluten', b] }, {})?.code,
  ).toBe('ALLERGEN_CONFLICT')
})
test('no implicit equivalence of tree nuts and peanuts', () =>
  expect(normalize(['peanuts'])).not.toContain('tree_nut'))
test('unsupported allergen fails closed', () =>
  expect(violation(p, item, { allergens: ['sesame'] })?.code).toBe('ALLERGEN_UNKNOWN'))
test('malformed data fails closed', () =>
  expect(violation(p, { ...item, allergens: JSON.parse('null') }, {})?.code).toBe('SAFETY_UNKNOWN'))
test('exclusions and budget accumulate', () =>
  expect(
    merge(
      { diet: 'jain', allergens: ['peanut'], max_total: 290 },
      { diet: 'veg', allergens: ['milk'], max_total: 310 },
    ),
  ).toMatchObject({ diet: 'jain', allergens: ['dairy', 'peanut'], max_total: 290 }))
test('inclusive budget', () => expect(checkTotal(p, {}, 30000)).toBeUndefined())
test('exclusive budget', () =>
  expect(checkTotal(p, { max_total: 299.99 }, 30000)?.code).toBe('BUDGET_EXCEEDED'))
test('paise precision', () => expect(paise(10.11) + paise(0.29)).toBe(1040))
test('at restaurant', () => expect(eta(p, item)).toBe(20))
test('distance rounded up', () => expect(eta(p, { ...item, lat: 28.01 })).toBe(23))
