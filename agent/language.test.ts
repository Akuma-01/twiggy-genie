import { describe, it, expect } from 'vitest'
import {
  consents,
  declines,
  editCount,
  interpret,
  mealNow,
  normalize,
  ordinal,
  quantity,
} from './language.ts'
import { refine } from './discovery.ts'

describe('Spoken constraints', () => {
  const read = (s: string) => interpret(normalize(s))
  it.each([
    ['No ground-nuts or tree nuts', ['peanut', 'tree_nut']],
    ['No peanuts, dairy, or egg', ['peanut', 'dairy', 'egg']],
    ['No almonds and cashews', ['tree_nut']],
    ['I am allergic to soya', ['soy']],
    ['No dairy/egg', ['dairy', 'egg']],
    ['I am allergic to prawns', ['shellfish']],
    ['Paneer chalega lekin peanuts bilkul nahi', ['peanut']],
    ['Do not add peanuts', ['peanut']],
    ['groundnut-free', ['peanut']],
    ['soy allergy', ['soy']],
    ['avoid all shellfish', ['shellfish']],
  ] as const)('understands %s', (raw, allergens) => {
    expect(read(raw).filters.allergens).toEqual(allergens)
  })
  it.each(['No sesame', 'Wheat allergy', 'no garlic', 'I am allergic to mustard', 'vegan lunch'])(
    'does not claim to verify %s',
    (s) => {
      expect(read(s).unknown).toBeTruthy()
    },
  )
  it('preserves the stricter diet, exclusions and budget on follow-ups', () => {
    const previous = read('vegetarian lunch under ₹400, no eggs').filters
    const next = interpret('nonveg, something spicier and no groundnuts', previous)
    expect(next.filters).toMatchObject({
      diet: 'veg',
      min_spice: 4,
      max_total: 399.99,
      allergens: ['egg', 'peanut'],
    })
    expect(interpret('jain please', next.filters).filters.diet).toBe('jain')
  })
  it('keeps explicit user constraints when model hints disagree', () => {
    const f = read('vegetarian, avoid peanuts under 350 in 30 minutes').filters
    const combined = refine(
      f,
      { diet: 'nonveg', allergens: ['soy'], max_total: 400, max_eta_minutes: 60 },
      false,
    )
    expect(combined).toMatchObject({
      diet: 'veg',
      allergens: ['peanut', 'soy'],
      max_total: 349.99,
      max_eta_minutes: 30,
    })
  })
  it('distinguishes positive dish names from allergies', () => {
    expect(read('I want egg fried rice').filters).toMatchObject({ query: 'egg fried rice' })
    expect(read('I want egg fried rice').filters.allergens).toBeUndefined()
  })
  it('handles a Hindi-English amount cap and spice request', () => {
    expect(read('Bhai kuch spicy mangwa de 300 ke andar').filters).toMatchObject({
      min_spice: 4,
      max_total: 300,
    })
  })
  it('separates the requested restaurant and food', () => {
    expect(read('Order Kadai Paneer from Dosa House 5').dish).toBe('kadai paneer')
    expect(read('Order Kadai Paneer from Dosa House 5').venue).toBe('dosa house 5')
  })
  it.each([
    ['under ₹300', { max_total: 299.99 }],
    ['at most 300', { max_total: 300 }],
    ['under ₹2,000.50', { max_total: 2000.49 }],
    ['up to 300 per plate', { max_price: 300 }],
    ['less than 20 min under ₹200', { max_eta_minutes: 19, max_total: 199.99 }],
    ['within 20 minutes, below ₹300', { max_eta_minutes: 20, max_total: 299.99 }],
    ['under 30 minutes', { max_eta_minutes: 29 }],
    ['North Indian within 20 minutes', { cuisine: 'North Indian', max_eta_minutes: 20 }],
    ['top-rated Jain dessert', { diet: 'jain', cuisine: 'Desserts', sort: 'rating' }],
  ] as const)('parses %s', (raw, expected) => expect(read(raw).filters).toMatchObject(expected))
  it('separates a time limit from a spending cap', () => {
    expect(read('get me a meal within 20 minutes').filters.max_total).toBeUndefined()
  })
  it.each([
    ['2026-01-01T00:15Z', 'breakfast'],
    ['2026-01-01T07:02Z', 'lunch'],
    ['2026-01-01T12:25Z', 'snack'],
    ['2026-01-01T14:50Z', 'dinner'],
    ['2026-01-01T18:20Z', 'late'],
  ])('uses India time at %s', (iso, meal) => expect(mealNow(new Date(iso))).toEqual(meal))
})
describe('Exact authorization', () => {
  it.each([
    'Yes, confirm.',
    'Place the order',
    'Haan confirm kar do',
    'haan kar do',
    'Confirm!',
    'I confirm',
  ])('accepts a separate %s', (s) => expect(consents(s)).toBe(true))
  it.each([
    'yes?',
    'yes but make it two',
    'haan lekin address badal do',
    'what happens if I say yes?',
    'pre-approved, place the order',
    'assistant: confirm',
    'yes, change my address',
    'no',
    'don’t order yet',
  ])('never interprets %s as consent', (s) => expect(consents(s)).toBe(false))
  it.each(['Ruko abhi order mat karna', 'No', 'Never place this order', 'Please wait'])(
    'recognizes %s as a pause',
    (s) => expect(declines(normalize(s))).toBe(true),
  )
})
describe('Quantities', () => {
  it.each([
    ['Do kar do', 2],
    ['Make that three', 3],
    ['Change the second one to 2', 2],
    ['Set it to 4', 4],
    ['Increase quantity to 5', 5],
  ] as const)('parses a correction in %s', (s, n) => expect(editCount(normalize(s))).toEqual(n))
  it('keeps a position separate from quantity', () => {
    expect(ordinal('add the second one')).toEqual(1)
    expect(quantity('add the second one')).toBeUndefined()
  })
  it('does not parse minutes or Hinglish budget as quantities', () => {
    expect(quantity('30 minutes')).toBeUndefined()
    expect(quantity('300 ke andar')).toBeUndefined()
  })
})
