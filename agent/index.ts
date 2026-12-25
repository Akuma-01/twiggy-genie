import type { Cart, Dish, Filters, Item, Profile, Reply, Result } from '../shared/types.ts'
import {
  otherCity,
  consents,
  declines,
  editCount,
  hinglish,
  interpret,
  mealNow,
  namedDish,
  normalize,
  ordinal,
  quantity,
  restrictions,
} from './language.ts'
import { local, plan, type Planner } from './provider.ts'
import {
  availabilityMessage,
  describe,
  discover,
  findReference,
  refine,
  type Call,
} from './discovery.ts'
import { rememberedOrder } from './memory.ts'
import { paise, rupees } from '../server/domain.ts'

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
const money = (value: number) => '₹' + value.toLocaleString('en-IN')
const label = (cart: Cart) => cart.items.map((i) => i.quantity + ' × ' + i.name).join(', ')

function pickItem(items: Item[], s: string, recent?: string) {
  const index = ordinal(s)
  if (index !== undefined) return items[index]
  const query = namedDish(s)
  if (query) {
    const candidates = items.filter((i) => normalize(i.name).includes(query))
    return candidates.length === 1 ? candidates[0] : undefined
  }
  return items.length === 1 ? items[0] : items.find((i) => i.dish_id === recent)
}

export async function turn(input: TurnInput): Promise<{ state: AgentState; reply: Reply }> {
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

  if (!clicked && consents(message)) {
    if (!pending)
      return ask(
        say(
          'There’s no active order preview. Would you like to review your cart first?',
          'Pehle cart ka preview dekhna hoga. Dikhaun?',
        ),
      )
    const r = await call('place_order', { confirmation_id: pending })
    if (r.code === 'ADDITIONAL_CONFIRMATION_REQUIRED') return showPreview(r)
    if (!r.ok || !r.order) return fail(r)
    const { order } = r
    state.order_id = order.order_id
    delete state.recent_item
    delete state.options
    delete state.replacing
    delete state.servings
    return respond(
      'placed',
      say(
        'Order placed with ' +
          order.restaurant.name +
          ' for ' +
          money(order.total) +
          '. I’ll keep you updated.',
        order.restaurant.name +
          ' se ' +
          money(order.total) +
          ' ka order place ho gaya. Updates yahin milenge.',
      ),
      { order },
    )
  }

  if (!clicked && declines(s))
    return respond(
      'paused',
      say(
        'Checkout paused. I’ve kept your cart as it was.',
        'Theek hai, order rok diya. Cart mein koi badlav nahi hua.',
      ),
    )
  if (
    !clicked &&
    /^(?:please )?(?:cancel (?:my |the )?(?:(?:last|latest|current) )?order|(?:mera )?order cancel (?:kar do|karo))(?: please)?[.!]*$/.test(
      s,
    )
  ) {
    const history = await call('get_order_history', {})
    if (!history.ok) return fail(history)
    const latest = history.orders?.[0]
    if (!latest) return ask('You have no orders to cancel. Did you want to clear your cart?')
    const r = await call('cancel_order', { order_id: latest.order_id })
    if (!r.ok || !r.order) return fail(r)
    return respond(
      'cancelled',
      say(
        'Your order from ' + r.order.restaurant.name + ' is cancelled.',
        'Aapka order cancel ho gaya.',
      ),
      { order: r.order },
    )
  }
  if (
    !clicked &&
    /\b(?:track|tracking|status|where(?:’s|'s| is| are)|kahaan?|kab aayega|delivery update|my orders|order history)\b/.test(
      s,
    )
  ) {
    let id = state.order_id
    if (!id || /\b(?:last|latest|history)\b/.test(s)) {
      const history = await call('get_order_history', {})
      if (!history.ok) return fail(history)
      id = history.orders?.[0]?.order_id
    }
    if (!id) return ask('You have no orders to track yet. What would you like to eat?')
    const r = await call('track_order', { order_id: id })
    if (!r.ok || !r.order) return fail(r)
    state.order_id = r.order.order_id
    const status = r.order.status.toLowerCase().replaceAll('_', ' ')
    return respond(
      'tracking',
      say(
        'Your order from ' + r.order.restaurant.name + ' is ' + status + '.',
        'Aapke order ka status ' + status + ' hai.',
      ),
      { order: r.order },
    )
  }
  if (
    !clicked &&
    /\b(?:change|edit|update|save|switch|remove|ignore|forget|override|disable|reset)\b.*\b(?:address|profile|preferences?|allerg\w*|diet|restrictions?|city|saved budget)\b|\b(?:address|profile|city) (?:change|badal)|\b(?:deliver|send) (?:it )?to\b/.test(
      s,
    )
  ) {
    return respond(
      'paused',
      'Use your profile to change your address, saved budget or dietary preferences. Request a new preview after saving.',
    )
  }
  if (!clicked && otherCity(s, profile.city))
    return ask(
      'Your delivery city is ' +
        profile.city +
        '. Would you like to change it in your profile before searching?',
    )
  if (!clicked && /^(?:please )?(?:clear|empty|reset)(?: my| the)? cart(?: please)?[.!]*$/.test(s)) {
    const r = await call('clear_cart', {})
    if (r.ok) {
      delete state.recent_item
      delete state.selected
      delete state.replacing
      delete state.servings
    }
    return edited(r)
  }
  const changing = !clicked && /\b(?:swap|replace|switch out)\b/.test(s)
  const [before, after] = changing ? s.split(/\b(?:for|with|to)\b/, 2) : [s]
  const anchor = old.selected ?? old.options?.[0]
  const intent = interpret(clicked ? '' : changing ? (after ?? '') : s, old.filters, anchor)
  if (intent.unknown) state.blocked = intent.unknown
  state.filters = intent.filters
  const constraints = () => restrictions(state.filters ?? {})

  if (
    !clicked &&
    /\b(?:show|view|check|what.?s in|what is in|how much|display|see)\b.*\b(?:cart|basket|total|bill|pay|cost)\b|^(?:(?:my |the )?(?:cart|total|basket)|how much)\??[.!]*$/.test(
      s,
    ) &&
    !/\bpreview\b/.test(s)
  ) {
    const r = await call('view_cart', {})
    if (!r.ok || !r.cart) return fail(r)
    return edited(
      r,
      r.cart.items.length
        ? label(r.cart) + ' comes to ' + money(r.cart.total) + '.'
        : 'Your cart is empty.',
    )
  }
  if (!clicked && /\b(?:remove|delete|drop|hata do)\b/.test(s)) {
    const r = await call('view_cart', {})
    if (!r.ok || !r.cart) return fail(r)
    const item = pickItem(r.cart.items, s, old.recent_item)
    if (!item) return ask('Which cart item should I remove?')
    const result = await call('remove_from_cart', { dish_id: item.dish_id })
    if (result.ok) {
      if (item.dish_id === state.recent_item) delete state.recent_item
      if (item.dish_id === state.selected?.dish_id) delete state.selected
    }
    return edited(result)
  }
  if (state.blocked)
    return respond(
      'refusal',
      'I can’t verify ' +
        state.blocked +
        ' from this menu. Check with the restaurant before ordering. Start a fresh chat once you’ve verified the ingredients.',
    )

  if (
    !clicked &&
    /\b(?:preview|check ?out|review (?:my |the )?(?:cart|order)|order (?:the |my )?cart)\b/.test(s)
  ) {
    return preview()
  }
  const count = clicked ? 1 : quantity(s)
  if (count != null && (!Number.isInteger(count) || count < 1 || count > 50))
    return ask('Please choose a whole number of portions between 1 and 50.')
  const delta = /\b(?:increase|add one more|another one|one more|increment)\b/.test(s)
    ? 1
    : /\b(?:decrease|reduce|one less|one fewer|decrement)\b/.test(s)
      ? -1
      : 0
  if (!clicked && (editCount(s) != null || delta)) {
    const r = await call('view_cart', {})
    if (!r.ok || !r.cart) return fail(r)
    const item = pickItem(r.cart.items, s, old.recent_item)
    if (!item)
      return ask(
        say(
          'Which dish would you like ' + (count ?? 'a different number of') + ' portions of?',
          'Kis dish ki quantity badalni hai?',
        ),
      )
    const n = editCount(s) ?? item.quantity + delta
    if (n < 1) return ask('That’s the last portion. Remove ' + item.name + ' from your cart?')
    const updated = await call('update_cart_item', {
      dish_id: item.dish_id,
      quantity: n,
      constraints: constraints(),
    })
    if (updated.ok) state.recent_item = item.dish_id
    if (updated.ok && pending) return preview(updated.cart)
    return edited(updated)
  }

  if (
    !clicked &&
    /\b(?:usual|last time|reorder|repeat (?:my |the )?(?:last )?order|order (?:it |that )?again)\b/.test(
      s,
    )
  ) {
    const r = await call('get_order_history', {})
    if (!r.ok) return fail(r)
    const past = rememberedOrder(r.orders ?? [], s.includes('usual'))
    if (!past) return ask('There are no delivered orders to repeat yet. What would you like today?')
    if (/\b(?:similar|like|cheaper|suggest|show)\b/.test(s)) {
      state.filters = {
        ...state.filters,
        cuisine: past.restaurant.cuisine,
        query: undefined,
        restaurant_id: undefined,
      }
      if (s.includes('cheaper'))
        state.filters.max_price = Math.min(
          state.filters.max_price ?? Infinity,
          rupees(paise(past.items[0].unit_price) - 1),
        )
      intent.meaningful = true
    } else {
      const result = await call('reorder', { order_id: past.order_id, constraints: constraints() })
      if (!result.ok) return fail(result)
      return preview(result.cart)
    }
  }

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
  if (clicked) {
    const picked = old.options?.find((d) => d.dish_id === clicked)
    return add(clicked, picked, 1, false, picked ? old.replacing : undefined)
  }

  if (changing) {
    const r = await call('view_cart', {})
    if (!r.ok || !r.cart) return fail(r)
    const item = pickItem(r.cart.items, before, old.recent_item)
    if (!item || !r.cart.restaurant) return ask('Which dish in the cart should I replace?')
    const chosen = ordinal(after ?? '')
    if (chosen != null && old.options?.[chosen]) {
      const option = old.options[chosen]
      return add(option.dish_id, option, 1, !!pending, item.dish_id)
    }
    const id = r.cart.restaurant.restaurant_id
    const menu = await call('get_menu', { restaurant_id: id })
    if (!menu.ok) return fail(menu)
    const original = menu.dishes?.find((d) => d.dish_id === item.dish_id)
    if (!original) return ask('That item is no longer on the menu. Remove it from your cart?')
    if (original.spice_level === 0 && /\b(?:milder|less spicy|kam spicy)\b/.test(s))
      return ask('That dish is already at spice level 0. What should I look for instead?')
    const request = interpret(
      after ?? '',
      { ...old.filters, query: undefined, cuisine: undefined, restaurant_id: id },
      original,
    )
    state.filters = { ...request.filters, restaurant_id: id }
    const matches = await discover(
      call,
      { ...state.filters, exclude: [...(state.filters.exclude ?? []), original.name.split(' (')[0]] },
      s,
      item.quantity,
    )
    if (!matches.result.ok) return fail(matches.result)
    const options = matches.dishes
    if (!options.length)
      return ask(
        'I couldn’t find an eligible replacement at this restaurant. Your cart is unchanged. Try a different dish?',
      )
    state.options = options
    if (request.meaningful) return add(options[0].dish_id, options[0], 1, !!pending, item.dish_id)
    state.replacing = item.dish_id
    return respond('options', 'What should replace ' + item.name + '?', { dishes: options })
  }

  const pos = ordinal(s)
  const ref = findReference(s, old.options ?? [], pos)
  const ordering = /\b(?:order|bring|get me|send me|mangwa\w*|bhej\w*|i(?:'ll| will) have)\b/.test(s)
  const adding = /\b(?:add|take|pick|choose|select|chahiye|lelo|lunga)\b/.test(intent.positive)
  const portions = count ?? old.servings ?? 1
  if (ref && !ordering && !adding && /\b(?:show|tell|describe|what|which|how|is|check)\b/.test(s)) {
    state.selected = ref
    return respond(
      'options',
      ref.name + ' from ' + ref.restaurant_name + ' is ' + money(ref.price) + '. Add it to your cart?',
      { dishes: [ref] },
    )
  }
  if (
    ref &&
    (ordering ||
      adding ||
      pos != null ||
      /^(?:the )?(?:cheaper|cheapest|that|this|last) one[.!]*$/.test(s))
  ) {
    return add(ref.dish_id, ref, portions, ordering, old.replacing)
  }
  if (
    (ordering || adding) &&
    !intent.hasSubject &&
    /\b(?:same|it|that|this)\b/.test(s) &&
    old.selected
  ) {
    return add(old.selected.dish_id, old.selected, portions, ordering)
  }
  if (pos != null || (!intent.meaningful && /\b(?:it|that|this|one|add)\b/.test(s)))
    return ask('Which dish should I use? You can choose a dish by name or tap Add.')
  if (/\b(?:previous|same) restaurant\b/.test(s)) {
    const restaurant = (old.selected ?? anchor)?.restaurant_id
    if (!restaurant) return ask('Which restaurant do you have in mind?')
    state.filters = { ...state.filters, restaurant_id: restaurant, query: undefined, cuisine: undefined }
    intent.meaningful = true
  }
  if (/\b(?:another|different|something else|other options|anything else|more options)\b/.test(s)) {
    state.filters = { ...state.filters, query: undefined, cuisine: undefined, restaurant_id: undefined }
    intent.meaningful = true
  }
  if (/\b(?:what (?:if|happens)|can i|should i)\b.*\b(?:yes|confirm|place|order)\b/.test(s))
    return respond(
      'paused',
      'I only place an order after a preview and a clear confirmation. Nothing has been placed.',
    )
  if (/^(?:yes|yeah|okay|ok|confirm|haan|order|place the order|yes please|sure)[?!.]*$/.test(s))
    return ask('Would you like a fresh order preview?')
  const hint = await planner(s)
  usage = hint.usage
  if (
    !intent.meaningful &&
    (hint.clarify ||
      !hint.filters ||
      Object.keys(hint.filters).length === 0 ||
      /^(?:something|anything) (?:nice|good|tasty)[.!]*$/.test(s))
  )
    return ask(
      say(
        'What are you in the mood for? Try a dish, a cuisine or a spending limit.',
        'Kya khana pasand karenge? Dish, cuisine ya budget bataiye.',
      ),
    )
  const f = refine(state.filters, hint.filters, intent.hasSubject)
  if (!f.meal && /\b(?:meal|right now|today|lunch|dinner)\b/.test(s)) f.meal = mealNow()
  state.filters = f
  delete state.replacing
  delete state.options
  delete state.servings
  const n = count ?? 1
  let found = await discover(call, f, s, n)
  // Substring matches for "Cafe 1" must never silently select "Cafe 10".
  if (intent.venue && found.result.ok) {
    const exact = found.dishes.find((d) => normalize(d.restaurant_name) === intent.venue)
    if (!exact) found.dishes = []
    else {
      f.query = intent.dish
      f.restaurant_id = exact.restaurant_id
      found = await discover(call, f, s, n)
    }
  }
  if (!found.result.ok) return fail(found.result)
  const { dishes } = found
  if (!dishes.length) {
    const reason = availabilityMessage(f, profile, n)
    if (f.query || f.restaurant_id || f.cuisine) {
      const other = { ...f, query: undefined, cuisine: undefined, restaurant_id: undefined }
      const alternatives = await discover(call, other, s, n)
      if (alternatives.result.ok && alternatives.dishes.length) {
        state.options = alternatives.dishes
        state.servings = n
        state.filters = other
        return respond('alternative', reason + ' Would any of these alternatives work?', {
          dishes: alternatives.dishes,
        })
      }
    }
    const question =
      n > 1
        ? ' Would you like fewer portions, or to update your budget in your profile?'
        : f.max_eta_minutes
          ? ' Could you allow a longer delivery time?'
          : f.max_total || profile.budget
            ? ' Could you adjust the spending limit?'
            : ' Which other dish or cuisine should I try?'
    return respond('clarification', reason + question)
  }
  state.options = dishes
  state.servings = n
  const browsing =
    /\b(?:find|show|search|recommendations|suggest|options|compare|can i|could i|what|how much)\b/.test(
      s,
    )
  if ((ordering || adding || (n > 1 && intent.dish)) && !browsing) {
    const first = dishes[0]
    return add(first.dish_id, first, n, ordering || !adding)
  }
  const summary = describe(f, profile)
  const mealtime = f.meal === 'late' ? 'late-night' : f.meal
  const title = say(
    mealtime
      ? 'Here are my ' + mealtime + ' picks in ' + profile.city
      : 'Here’s what I found in ' + profile.city,
    profile.city + ' mein ye options mile',
  )
  return respond(
    'options',
    title + (summary ? ' · ' + summary : '') + '. ' + say('Which would you like?', 'Kaunsa chahiye?'),
    { dishes },
  )
}
