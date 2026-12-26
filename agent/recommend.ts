import type { Filters } from '../shared/types.ts'
import { ordinal, normalize, mealNow } from './language.ts'
import { availabilityMessage, describe, discover, findReference, refine } from './discovery.ts'
import { money, type Context } from './context.ts'

export async function recommend(c: Context) {
  const { s, old, state, profile, planner, say, ask, respond, fail, call, add, anchor, intent, count } =
    c
  const pos = ordinal(s)
  const ref = findReference(s, old.options ?? [], pos)
  const ordering =
    /\b(?:order|preview|bring|get me|send me|mangwa\w*|bhej\w*|i(?:'ll| will) have)\b/.test(s)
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
  c.setUsage(hint.usage)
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
  const f = refine(state.filters ?? {}, hint.filters, intent.hasSubject)
  if (!f.meal && /\b(?:meal|right now|today|lunch|dinner)\b/.test(s)) f.meal = mealNow()
  state.filters = f
  delete state.replacing
  delete state.options
  delete state.selected
  delete state.servings
  const n = count ?? 1
  let found = await discover(call, f, s, n, intent.venue ? undefined : intent.dish)
  // Substring matches for "Cafe 1" must never silently select "Cafe 10".
  if (intent.venue && found.result.ok) {
    const exact = found.result.restaurants?.find((r) => normalize(r.name) === intent.venue)
    if (!exact) found.dishes = []
    else {
      f.query = intent.dish
      f.restaurant_id = exact.restaurant_id
      found = await discover(call, f, s, n, intent.dish)
    }
  }
  if (!found.result.ok) return fail(found.result)
  const { dishes } = found
  if (!dishes.length) return alternatives(c, f, n)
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
  const weather = found.result.weather
  const conditions = weather
    ? weather.temperature_c +
      '°C in ' +
      weather.city +
      ' with ' +
      weather.precipitation_mm +
      ' mm of precipitation. '
    : f.weather
      ? 'Local weather unavailable. '
      : ''
  const title =
    conditions +
    say(
      mealtime
        ? 'Here are my ' + mealtime + ' picks in ' + profile.city
        : 'Here’s what I found in ' + profile.city,
      profile.city + ' mein ye options mile',
    )
  return respond(
    'options',
    title + (summary ? ' · ' + summary : '') + '. ' + say('Which would you like?', 'Kaunsa chahiye?'),
    { dishes, weather },
  )
}

// Offer a related item only within the same safety, price and delivery limits.
// A suggestion is never an authorization to add a substitute.
async function alternatives(c: Context, f: Filters, n: number) {
  const { state, profile, intent, call, s, respond } = c
  const reason = availabilityMessage(f, profile, n)
  const sweet =
    f.cuisine === 'Desserts' ||
    /\b(?:dessert|brownie|custard|chocolate|jamun|rasmalai|chikki|ice cream)\b/.test(intent.dish ?? '')
  if (sweet)
    return respond('clarification', reason + ' Would you like to look for snacks with the same limits?')
  if (f.query || f.restaurant_id || f.cuisine) {
    const related = intent.dish?.match(
      /\b(?:paneer|chicken|mutton|rice|dosa|pav|salad|chaat|vada|dal|noodles|fish|prawn|crab)\b/,
    )?.[0]
    const terms = related && related !== f.query ? [related, undefined] : [undefined]
    for (const query of terms) {
      const other = { ...f, query, cuisine: undefined, restaurant_id: undefined }
      const choices = await discover(call, { ...other, limit: 50 }, s, n, query, true)
      if (!choices.result.ok) break
      if (choices.dishes.length) {
        state.options = choices.dishes
        state.servings = n
        state.filters = other
        return respond('alternative', reason + ' Would any of these alternatives work?', {
          dishes: choices.dishes,
        })
      }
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
