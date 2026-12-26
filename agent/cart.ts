import type { Item } from '../shared/types.ts'
import { namedDish, normalize, ordinal, editCount, interpret } from './language.ts'
import { discover } from './discovery.ts'
import { label, money, type Context } from './context.ts'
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

export async function cartAction(c: Context) {
  const {
    s,
    clicked,
    old,
    state,
    pending,
    say,
    ask,
    respond,
    fail,
    edited,
    call,
    preview,
    add,
    count,
    constraints,
  } = c
  const revision = s.match(
    /^(?:please )?(?:raise|revise|set|change|increase|lower|reduce|update) (?:the |my )?(?:cart |order )?budget to (?:₹|rs\.?|inr)?\s*(\d+(?:\.\d{1,2})?)(?: rupees?)?[.!]?$/,
  )
  if (!clicked && revision) {
    const amount = Number(revision[1])
    const r = await call('revise_cart_budget', { max_total: amount })
    if (!r.ok) {
      state.filters = old.filters
      return fail(r)
    }
    state.filters = { ...old.filters, max_total: amount }
    return edited(
      r,
      'Cart limit set to ' +
        money(amount) +
        '. Your saved profile is unchanged. Preview again before ordering.',
    )
  }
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
  if (!clicked && /\b(?:remove|delete|drop|hata do)\b/.test(c.intent.positive)) {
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
    !c.changing &&
    editCount(s) == null &&
    !/\b(?:add|pick|choose|select)\b/.test(c.intent.positive) &&
    /\b(?:preview|check ?out|review (?:my |the )?(?:cart|order)|order (?:the |my )?cart)\b/.test(s)
  ) {
    return preview()
  }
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
    if (updated.ok && (pending || /\bpreview\b/.test(s))) return preview(updated.cart)
    return edited(updated)
  }

  if (clicked) {
    const picked = old.options?.find((d) => d.dish_id === clicked)
    return add(clicked, picked, 1, false, picked ? old.replacing : undefined)
  }

  if (c.changing) return swap(c)
}

async function swap(c: Context) {
  const { s, old, state, pending, call, fail, ask, respond, before, after, add } = c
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
    request.dish,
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
