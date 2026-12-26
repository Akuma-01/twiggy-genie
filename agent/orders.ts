import { consents, declines, otherCity } from './language.ts'
import { money, type Context } from './context.ts'
import { rememberedOrder } from './memory.ts'
import { paise, rupees } from '../server/domain.ts'

// Checkout may run only on the exact text of a new user turn. This handler
// precedes model interpretation and has no model argument.
export async function orderAction(c: Context) {
  const { clicked, message, pending, s, profile, state, call, fail, showPreview, ask, say, respond } = c
  if (!clicked && consents(message)) {
    if (!pending || state.blocked)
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
    delete state.selected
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

  if (!clicked && declines(c.changing ? s : c.intent.positive.trim()))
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
    /\b(?:track|tracking|status|where(?:’s|'s| is| are)|kahaa?n?|kab aayega|delivery update|my orders|order history)\b/.test(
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
}
export async function recall(c: Context) {
  const { clicked, s, call, ask, fail, state, intent, constraints, preview } = c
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
}
