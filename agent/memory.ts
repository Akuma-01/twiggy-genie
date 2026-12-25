import type { Order } from '../shared/types.ts'

export function rememberedOrder(orders: Order[], usual: boolean) {
  const history = orders.filter((o) => o.status === 'DELIVERED')
  if (!usual) return history[0]
  // Compare the actual baskets, ignoring line order. A tie goes to the latest.
  const key = (o: Order) =>
    o.items
      .map((i) => i.dish_id + 'x' + i.quantity)
      .sort()
      .join('|')
  const counts = new Map<string, number>()
  let top = 0
  for (const order of history) {
    const count = (counts.get(key(order)) ?? 0) + 1
    counts.set(key(order), count)
    top = Math.max(top, count)
  }
  return history.find((o) => counts.get(key(o)) === top)
}
