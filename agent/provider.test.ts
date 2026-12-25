import { describe, it, expect, afterEach, vi } from 'vitest'
import { plan, type Planner } from './provider.ts'
import { turn } from './index.ts'
import type { Profile, Result, Order } from '../shared/types.ts'
import { rememberedOrder } from './memory.ts'

const profile: Profile = {
  display_name: 'Private test name',
  city: 'Pune',
  address: 'Private test address',
  lat: 18.5,
  lng: 73.8,
  diet: 'veg',
  budget: 500,
  allergens: ['peanut'],
  account_type: 'eval',
}
const mockProvider: Planner = async () => ({
  usage: { provider: 'mock', model: 'test fixture', input_tokens: 1, output_tokens: 1 },
  filters: { diet: 'nonveg', max_total: 510, max_eta_minutes: 45, query: 'paneer' },
})
const noMatches = async (): Promise<Result> => ({ ok: true, dishes: [] })

function configure(fetchMock: typeof fetch) {
  vi.stubEnv('LLM_PROVIDER', 'groq')
  vi.stubEnv('GROQ_API_KEY', 'test-only')
  vi.stubGlobal('fetch', fetchMock)
}
function completion(name: string, args: string) {
  return Response.json({
    choices: [{ message: { tool_calls: [{ function: { name, arguments: args } }] } }],
    usage: { prompt_tokens: 14, completion_tokens: 9 },
  })
}
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})
describe('Planner boundaries', () => {
  it('uses a validated search tool call and records metered tokens', async () => {
    const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) =>
      completion('search_restaurants', '{"cuisine":"North Indian"}'),
    )
    configure(fetchMock)
    const input = 'I fancy something from the north, private@example.org'
    const response = await turn({ profile, message: input, state: {}, call: noMatches })
    expect(response.reply.usage).toMatchObject({ provider: 'groq', input_tokens: 14, output_tokens: 9 })
    expect(response.state.filters?.cuisine).toBe('North Indian')
    const body = String(fetchMock.mock.calls[0][1]?.body)
    for (const field of [
      profile.address,
      profile.display_name,
      'private@example.org',
      'place_order',
      'confirmation_id',
      'cancel_order',
    ])
      expect(body).not.toContain(field)
  })
  it('does not grant a model a checkout action', async () => {
    configure(async () => completion('place_order', '{"confirmation_id":"evil"}'))
    const call = vi.fn(noMatches)
    const out = await turn({
      profile,
      message: 'I would like something spicy',
      state: { pending: 'real' },
      call,
    })
    expect(out.reply.usage?.fallback).toBe(true)
    expect(out.state.pending).toBeUndefined()
    expect(call).toHaveBeenCalledExactlyOnceWith(
      'search_restaurants',
      expect.objectContaining({ min_spice: 4 }),
    )
  })
  it('validates unknown fields even when the tool name is valid', async () => {
    configure(async () => completion('search_restaurants', '{"query":"a","budget_override":true}'))
    const out = await plan('a')
    expect(out.filters).toBeUndefined()
    expect(out.usage).toMatchObject({ input_tokens: 14, output_tokens: 9, fallback: true })
  })
  it.each([
    [
      'timeout',
      async () => {
        throw new DOMException('timed out', 'TimeoutError')
      },
    ],
    ['rate limit', async () => new Response(null, { status: 429 })],
    ['malformed body', async () => new Response('x')],
    ['invalid arguments', async () => completion('search_restaurants', '{"max_total":-1}')],
  ] as const)('uses local filters once after %s', async (_reason, response) => {
    const fetchMock = vi.fn(response)
    configure(fetchMock)
    const call = vi.fn(noMatches)
    const out = await turn({ profile, message: 'Find something spicy under ₹300', state: {}, call })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(out.reply.usage?.fallback).toBe(true)
    expect(call).toHaveBeenCalledExactlyOnceWith(
      'search_restaurants',
      expect.objectContaining({ max_total: 299.99, min_spice: 4 }),
    )
  })
  it('merges a mock plan without relaxing a spoken restriction', async () => {
    const call = vi.fn(noMatches)
    await turn({
      profile,
      message: 'vegetarian food within 20 minutes under ₹300',
      state: {},
      call,
      planner: mockProvider,
    })
    expect(call).toHaveBeenNthCalledWith(
      1,
      'search_restaurants',
      expect.objectContaining({ diet: 'veg', max_total: 299.99, max_eta_minutes: 20, query: 'paneer' }),
    )
  })
  it('does not invoke a provider to decide consent or cancellation', async () => {
    const planner = vi.fn(mockProvider)
    const call = vi.fn(noMatches)
    const state = { pending: 'test-only' }
    for (const message of ['yes', 'cancel my order', 'no'])
      await turn({ profile, message, state, call, planner })
    expect(planner).not.toHaveBeenCalled()
    expect(call).toHaveBeenNthCalledWith(1, 'place_order', { confirmation_id: 'test-only' })
  })
})
describe('Preference evidence', () => {
  const order = (order_id: string, dish_id: string, status: Order['status'] = 'DELIVERED'): Order => ({
    order_id,
    items: [{ dish_id, quantity: 1, line_total: 250, unit_price: 250, name: 'Test dish' }],
    restaurant: {
      restaurant_id: 'R000',
      name: 'Test kitchen',
      cuisine: 'Healthy',
      rating: 4,
      is_open: true,
      city: 'Pune',
      open_hours: '10:00-23:00',
    },
    status,
    total: 250,
    address: 'Test address',
    timeline: [],
    created_at: '2026-12-25',
    estimated_delivery_at: '2026-12-25',
    cancellable: false,
  })
  const orders = [
    order('a', 'A', 'CANCELLED'),
    order('b', 'B'),
    order('c', 'C'),
    order('d', 'C'),
    order('e', 'A', 'PLACED'),
  ]
  it('only considers delivered orders', () => expect(rememberedOrder(orders, false)?.order_id).toBe('b'))
  it('identifies the most repeated delivered basket', () =>
    expect(rememberedOrder(orders, true)?.order_id).toBe('c'))
  it('sends only an order reference and current constraints to reorder', async () => {
    const call = vi.fn(async (name: string): Promise<Result> =>
      name === 'get_order_history' ? { ok: true, orders } : { ok: false, code: 'DIET_CONFLICT' },
    )
    const r = await turn({
      profile,
      message: 'Order my usual',
      state: { filters: { diet: 'jain' } },
      call,
    })
    expect(call).toHaveBeenNthCalledWith(2, 'reorder', {
      order_id: 'c',
      constraints: expect.objectContaining({ diet: 'jain' }),
    })
    expect(r.reply.kind).toBe('refusal')
    expect(r.state.pending).toBeUndefined()
    expect(call).toHaveBeenCalledTimes(2)
  })
})
