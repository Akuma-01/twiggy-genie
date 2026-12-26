import type { Db } from './db.ts'
import { profile } from './auth.ts'
import { lockedDishes } from './catalogue.ts'
import { checkTotal, reject, violation } from './domain.ts'
import type { Item, Profile } from '../shared/types.ts'

export async function checkMember(db: Db, id: string, member: string, p: Profile, restaurantId: string) {
  const items = (
    await db.query<Pick<Item, 'dish_id' | 'quantity'>>(
      'select dish_id,quantity from group_items where group_id=$1 and user_id=$2 order by dish_id',
      [id, member],
    )
  ).rows
  const rows = await lockedDishes(
    db,
    items.map((i) => i.dish_id),
  )
  let subtotal = 0
  for (const item of items) {
    const d = rows.find((r) => r.dish_id === item.dish_id)
    if (!d || d.restaurant_id !== restaurantId)
      reject('CART_RESTAURANT_CONFLICT', 'Use the shared restaurant menu.')
    const issue = violation(p, d, {})
    if (issue) throw issue
    subtotal += d.price_paise * item.quantity
  }
  const cap = checkTotal(p, {}, subtotal)
  if (cap) throw cap
  return items
}

// A member may edit their profile between collection and checkout. Freeze
// the relevant rows for this transaction and bind versions to the preview.
export async function checkGroup(db: Db, id: string, host: string, restaurantId: string) {
  const contributors = (
    await db.query<{ user_id: string }>(
      `select distinct user_id from group_items where group_id=$1 order by user_id`,
      [id],
    )
  ).rows
  try {
    await db.query(
      'select user_id from profiles where user_id=any($1::uuid[]) order by user_id for share nowait',
      [contributors.map((r) => r.user_id)],
    )
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === '55P03')
      reject('GROUP_BUSY', 'Someone is editing preferences. Try again.')
    throw err
  }
  const versions: string[] = []
  const quantities = new Map<string, number>()
  for (const { user_id } of contributors) {
    const p = await profile(db, user_id)
    versions.push(user_id + '/' + p.version)
    try {
      const items = await checkMember(db, id, user_id, p, restaurantId)
      for (const i of items) quantities.set(i.dish_id, (quantities.get(i.dish_id) ?? 0) + i.quantity)
    } catch (err) {
      if (user_id !== host)
        reject(
          'GROUP_CONFLICT',
          'A participant needs to review their dishes and preferences. Reopen the group to make changes.',
        )
      throw err
    }
  }
  return { quantities, versions }
}
