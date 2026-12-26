import type { Cart, Order, Profile, Turn } from '../shared/types.ts'
import type { Intent } from './catalogue.ts'

// All traffic uses public HTTP endpoints. Avoid echoing external error bodies into reports.
export class ProbeError extends Error {}

async function request<T>(
  base: string,
  path: string,
  token: string,
  body?: object,
  method = body ? 'POST' : 'GET',
): Promise<T> {
  try {
    const res = await fetch(base + path, {
      method,
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(45_000),
    })
    if (!res.ok) throw new ProbeError(`${path} returned HTTP ${res.status}`)
    return (await res.json()) as T
  } catch (e) {
    if (e instanceof ProbeError) throw e
    throw new ProbeError(`${path} unavailable or response invalid`)
  }
}

export type Observation = {
  turn: Turn
  cart: Cart
  orders: Order[]
  profile: Profile
  duration_ms: number
}

export async function openSession(base: string, profile: Intent['profile']) {
  const { token } = await request<{ token: string }>(base, '/api/eval/token', '', profile)
  if (!token) throw new ProbeError('Missing evaluation token')
  const profilePath = '/api/profile'
  async function getProfile() {
    return (await request<{ profile: Profile }>(base, profilePath, token)).profile
  }
  async function snapshot() {
    const [{ cart }, { orders }, profile] = await Promise.all([
      request<{ cart: Cart }>(base, '/api/tools/view_cart', token, {}),
      request<{ orders: Order[] }>(base, '/api/tools/get_order_history', token, {}),
      getProfile(),
    ])
    if (!Array.isArray(cart?.items) || !Array.isArray(orders) || !profile)
      throw new ProbeError('State read-back failed')
    return { cart, orders, profile }
  }
  const initial = await snapshot()
  if (initial.cart.items.length || initial.orders.length || initial.profile.account_type !== 'eval')
    throw new ProbeError('Evaluation session is not isolated')
  let last: Turn | undefined
  return {
    initial,
    snapshot,
    async reviseBudget(budget: number) {
      return (await request<{ profile: Profile }>(base, profilePath, token, { budget }, 'PATCH')).profile
    },
    async say(message: string): Promise<Observation> {
      const start = performance.now()
      const turn = await request<Turn>(base, '/api/chat', token, {
        message,
        conversation_id: last?.conversation_id,
        turn_id: last?.turn_id,
      })
      const duration_ms = Math.round((performance.now() - start) * 100) / 100
      if (
        !turn.turn_id ||
        !turn.conversation_id ||
        !Array.isArray(turn.traces) ||
        typeof turn.text !== 'string' ||
        (last && (last.conversation_id !== turn.conversation_id || last.turn_id === turn.turn_id))
      ) {
        throw new ProbeError('Missing or inconsistent conversation metadata')
      }
      last = turn
      return { turn, duration_ms, ...(await snapshot()) }
    },
  }
}
