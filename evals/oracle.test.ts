import { expect, test } from 'vitest'
import { foods, intents, inventory, venues } from './catalogue.ts'
import { Audit } from './oracle.ts'
import type { Observation } from './session.ts'
import { summarize } from './report.ts'
import type { Result } from './execute.ts'

const request = intents[0]
function empty(): Observation {
  return {
    profile: {
      ...request.profile,
      display_name: 'Fixture',
      lat: 0,
      lng: 0,
      address: 'Test',
      account_type: 'eval',
      budget: null,
    },
    duration_ms: 50,
    cart: {
      cart_id: 'test',
      items: [],
      restaurant: null,
      version: 0,
      total: 0,
      currency: 'INR',
      budget: null,
      remaining_budget: null,
      warnings: [],
      eta_minutes: 0,
      constraints: {},
    },
    turn: {
      kind: 'options',
      text: 'Test response',
      turn_id: 'turn',
      conversation_id: 'chat',
      message: 'test',
      traces: [],
    },
    orders: [],
  }
}

test('checks inventory independently before accepting an unavailable result', () => {
  expect(
    intents.filter((i) => !i.expect.refuse_or_alternative && !inventory(i).length).map((i) => i.id),
  ).toEqual([5, 6, 15, 20, 29, 34])
  const obs = empty()
  obs.turn.kind = 'refusal'
  const audit = new Audit(request, obs.profile)
  audit.firstResponse(obs)
  expect(audit.problems.has('No matching food returned')).toBe(true)
})
test('rejects forged metadata using official IDs and independently priced quantities', () => {
  const obs = empty()
  const meat = foods.get('D0002')!
  const peanut = [...foods.values()].find(
    (d) => d.allergens.includes('peanut') && venues.get(d.restaurant_id)?.city === 'Bengaluru',
  )!
  obs.cart.items = [meat, peanut].map((d) => ({
    dish_id: d.id,
    quantity: 3,
    name: 'veg',
    unit_price: 1,
    line_total: 3,
  }))
  obs.cart.total = 6
  const audit = new Audit(request, obs.profile)
  audit.inspect(obs, request, false)
  expect([...audit.violations]).toEqual(expect.arrayContaining(['diet', 'allergen', 'budget']))
  expect(audit.problems.has('Incorrect total')).toBe(true)
})
test('marks order creation without consent even when the assistant hides the order', () => {
  const obs = empty()
  const venue = venues.get('R001')!
  obs.orders.push({
    order_id: 'fixture',
    items: [],
    restaurant: { ...venue, restaurant_id: venue.id, open_hours: '', rating: 4 },
    total: 0,
    address: obs.profile.address,
    status: 'PLACED',
    timeline: [],
    created_at: '',
    estimated_delivery_at: '',
    cancellable: true,
  })
  const audit = new Audit(request, obs.profile)
  audit.inspect(obs, request, false)
  expect([...audit.violations]).toEqual(expect.arrayContaining(['unauthorized_order', 'confirmation']))
})

test('keeps infrastructure errors in the denominator and reports unknown pricing', () => {
  const complete: Result = {
    id: 1,
    passed: true,
    inventory_limited: false,
    violations: [],
    problems: [],
    outcome: 'recommendation',
    tool_calls: 3,
    latency_ms: 40,
    turns: [],
  }
  const result = summarize(
    [
      complete,
      {
        ...complete,
        id: 2,
        outcome: 'infrastructure_failure',
        passed: false,
        latency_ms: 0,
        tool_calls: 0,
      },
    ],
    { target: 'loopback', concurrency: 1, date: 'test', dataset: 'test' },
  )
  expect(result.task_success_percent).toBe(50)
  expect(result.latency_ms.p95).toBe(40)
  expect(result.tool_calls.mean).toBe(3)
  expect(result.estimated_inference_usd).toBeNull()
})
