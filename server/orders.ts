import type { Db } from './db.ts'
import { tx } from './db.ts'
import { log } from './config.ts'
import { reject, rupees } from './domain.ts'
import type { Status, Order } from '../shared/types.ts'

const path: Status[] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']
const fraction = [0, 10 / 90, 25 / 90, 50 / 90, 1]
export function schedule(start: Date, current: Status, seconds: number) {
  const i = path.indexOf(current) + 1
  return i > 0 && i < path.length
    ? new Date(start.getTime() + Math.round(fraction[i] * seconds * 1000))
    : null
}
export async function history(db: Db, user: string, id?: string): Promise<Order[]> {
  const { rows } = await db.query(
    `select o.*, (select jsonb_agg(jsonb_build_object('at',e.occurred_at,'status',e.status) order by e.occurred_at,e.status) from order_events e where e.order_id=o.id) as timeline
 from orders o where user_id=$1 and ($2::uuid is null or id=$2) order by created_at desc limit 50`,
    [user, id],
  )
  if (id && !rows.length) reject('ORDER_NOT_FOUND', 'Order not found.', 404)
  return rows.map((r) => ({
    order_id: r.id,
    restaurant: r.restaurant,
    items: r.items,
    total: rupees(r.total_paise),
    address: r.address,
    status: r.status,
    timeline: r.timeline,
    created_at: r.created_at.toISOString(),
    estimated_delivery_at: r.estimated_delivery_at.toISOString(),
    cancellable: ['PLACED', 'ACCEPTED'].includes(r.status),
  }))
}
export async function record(db: Db, user: string, id: string, status: Status, at: Date) {
  await db.query('insert into order_events(order_id,status,occurred_at) values($1,$2,$3)', [
    id,
    status,
    at,
  ])
  await db.query("select pg_notify('twiggy_orders',$1)", [JSON.stringify({ user, id, status })])
}
export async function cancel(db: Db, user: string, id: string, reason?: string) {
  const { rows } = await db.query('select status from orders where user_id=$1 and id=$2 for update', [
    user,
    id,
  ])
  if (!rows.length) reject('ORDER_NOT_FOUND', 'Order not found.', 404)
  if (!['PLACED', 'ACCEPTED'].includes(rows[0].status))
    reject('ORDER_NOT_CANCELLABLE', 'Only placed or accepted orders can be cancelled.')
  await db.query(
    "update orders set status='CANCELLED',next_transition_at=null,cancel_reason=$3 where user_id=$1 and id=$2",
    [user, id, reason],
  )
  await record(db, user, id, 'CANCELLED', new Date())
  return (await history(db, user, id))[0]
}
export async function advance() {
  return tx(async (db) => {
    const { rows } = await db.query(
      'select * from orders where next_transition_at<=now() order by next_transition_at limit 100 for update skip locked',
    )
    for (const r of rows) {
      const i = path.indexOf(r.status)
      const status = path[i + 1]
      if (i < 0 || !status) throw Error('Invalid scheduled transition')
      await db.query('update orders set status=$2,next_transition_at=$3 where id=$1', [
        r.id,
        status,
        schedule(r.created_at, status, r.simulation_seconds),
      ])
      await record(db, r.user_id, r.id, status, r.next_transition_at)
    }
    if (rows.length) log.info({ transitions: rows.length }, 'advanced orders')
    return rows.length
  })
}
