import type { Cart, Dish, Filters, Profile, Reply, Result } from '../shared/types.ts'
import { hinglish, normalize, restrictions, interpret, quantity } from './language.ts'
import { local, plan, type Planner } from './provider.ts'
import type { Call } from './discovery.ts'
export type AgentState = {
  filters?: Filters
  options?: Dish[]
  servings?: number
  selected?: Dish
  recent_item?: string
  order_id?: string
  pending?: string
  blocked?: string
  replacing?: string
}
export type TurnInput = {
  message: string
  profile: Profile
  state: AgentState
  call: Call
  add_dish_id?: string
  planner?: Planner
}
export const money = (value: number) => '₹' + value.toLocaleString('en-IN')
export const label = (cart: Cart) => cart.items.map((i) => i.quantity + ' × ' + i.name).join(', ')

export function createContext(input: TurnInput) {
  const { state: old, message, profile, add_dish_id: clicked, planner = plan } = input
  // A pending checkout lasts only until the next user action. A correction,
  // a refusal, or even an unrelated question must never authorize that preview.
  const state: AgentState = { ...old }
  const { pending } = state
  delete state.pending
  const s = normalize(message)
  const hi = hinglish(s)
  const say = (en: string, hindi: string) => (hi ? hindi : en)
  let usage: Reply['usage'] = local
  let calls = 0
  const call: Call = async (name, args) => {
    if (++calls > 6) return { ok: false, code: 'CALL_LIMIT', message: 'Please try one step at a time.' }
    return input.call(name, args)
  }
  const respond = (kind: string, text: string, extra: Partial<Reply> = {}) => ({
    state,
    reply: { kind, text, usage, ...extra },
  })
  const ask = (text: string) => respond('clarification', text)
  const fail = (r: Result) => {
    if (!r.code)
      return respond(
        'error',
        'I couldn’t verify the result. Please check your cart or orders before trying again.',
      )
    switch (r.code) {
      case 'CART_RESTAURANT_CONFLICT':
        return ask('Your cart is from another restaurant. Keep those items or clear the cart first?')
      case 'BUDGET_EXCEEDED':
        return ask(
          (r.message ?? 'That exceeds your spending limit.') +
            ' Would you like fewer portions or cheaper options? You can change your saved limit in your profile.',
        )
      case 'CART_EMPTY':
        return ask('Your cart is empty. What would you like to add?')
      case 'CONFIRMATION_INVALID':
      case 'CONFIRMATION_EXPIRED':
      case 'CONFIRMATION_ALREADY_USED':
      case 'CART_CHANGED':
      case 'PROFILE_CHANGED':
        return respond(
          'paused',
          'This preview is no longer valid. Check your cart and orders, then request a fresh preview to continue.',
        )
      default:
        return respond(
          'refusal',
          r.message ?? 'I couldn’t complete that action. Check your cart before trying again.',
        )
    }
  }
  function showPreview(r: Result, cart?: Cart) {
    if (!r.preview || !r.confirmation_id) {
      const failed = fail(r)
      return { ...failed, reply: { ...failed.reply, cart } }
    }
    state.pending = r.confirmation_id
    const { stage, cart: summary, requires_additional_confirmation } = r.preview
    const total = money(summary.total)
    const copy =
      stage === 2
        ? say(
            'One more check. Your total is ' +
              total +
              ', above ₹2,000. Confirm again to place this order?',
            total + ' ka order ₹2,000 se zyada hai. Ek baar aur confirm karein?',
          )
        : say(
            'Review ' +
              label(summary) +
              ' for ' +
              total +
              '. ' +
              (requires_additional_confirmation ? 'I’ll ask twice because this exceeds ₹2,000. ' : '') +
              'Confirm this order?',
            label(summary) +
              ' ka total ' +
              total +
              ' hai. ' +
              (requires_additional_confirmation
                ? '₹2,000 se zyada hai, do baar confirm karna hoga. '
                : '') +
              'Order confirm karein?',
          )
    return respond(stage === 2 ? 'additional_confirmation' : 'preview', copy, {
      preview: r.preview,
      cart: summary,
    })
  }
  const preview = async (cart?: Cart) =>
    showPreview(await call('preview_order', { constraints: restrictions(state.filters ?? {}) }), cart)
  function edited(r: Result, text?: string) {
    if (!r.ok || !r.cart) return fail(r)
    return respond(
      'cart',
      text ??
        (r.cart.items.length
          ? say(
              'Your cart is now ' + money(r.cart.total) + '. Preview it when you’re ready.',
              'Cart ka total ' + money(r.cart.total) + ' hai. Preview dekhein?',
            )
          : 'Your cart is empty.'),
      { cart: r.cart },
    )
  }

  const changing = !clicked && /\b(?:swap|replace|switch out)\b/.test(s)
  const [before, after] = changing ? s.split(/\b(?:for|with|to)\b/, 2) : [s]
  const anchor = old.selected ?? old.options?.[0]
  const intent = interpret(clicked ? '' : changing ? (after ?? '') : s, old.filters, anchor)
  if (intent.unknown) state.blocked = intent.unknown
  state.filters = intent.filters
  const constraints = () => restrictions(state.filters ?? {})
  const count = clicked ? 1 : quantity(s)
  const add = async (
    dishId: string,
    dish: Dish | undefined,
    n: number,
    show: boolean,
    replace?: string,
  ) => {
    const r = await call(
      replace ? 'replace_cart_item' : 'add_to_cart',
      replace
        ? { dish_id: replace, new_dish_id: dishId, constraints: constraints() }
        : { dish_id: dishId, quantity: n, constraints: constraints() },
    )
    if (!r.ok || !r.cart) return fail(r)
    state.recent_item = dishId
    state.selected = dish
    delete state.replacing
    delete state.servings
    return show ? preview(r.cart) : edited(r)
  }

  return {
    setUsage: (value: Reply['usage']) => {
      usage = value
    },
    s,
    clicked,
    old,
    state,
    pending,
    profile,
    message,
    planner,
    say,
    call,
    respond,
    ask,
    fail,
    edited,
    showPreview,
    preview,
    add,
    changing,
    before,
    after,
    anchor,
    intent,
    constraints,
    count,
  }
}
export type Context = ReturnType<typeof createContext>
