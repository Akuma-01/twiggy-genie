import type { Express } from 'express'
import { z } from 'zod'
import { authenticate, profile } from './auth.ts'
import { tx, type Db } from './db.ts'
import { edit } from './cart.ts'
import { checkGroup, checkMember } from './group-policy.ts'
import { hash, secret, reject, rupees } from './domain.ts'
import type { Group } from '../shared/group.ts'

type Meta = {
  id: string
  host_id: string
  restaurant_id: string
  city: string
  restaurant_name: string
  status: Group['status']
}
const selectGroup = `select g.id,g.host_id,g.restaurant_id,g.status,r.city,r.name restaurant_name from group_orders g join restaurants r on r.id=g.restaurant_id`
async function memberGroup(db: Db, user: string, id: string, lock = false) {
  const group = (
    await db.query<Meta>(
      selectGroup +
        ' join group_members m on m.group_id=g.id where g.id=$1 and m.user_id=$2' +
        (lock ? ' for update of g' : ''),
      [id, user],
    )
  ).rows[0]
  if (!group) reject('NOT_FOUND', 'Group unavailable.', 404)
  return group
}
async function summary(db: Db, user: string, g: Meta): Promise<Group> {
  const rows = (
    await db.query(
      `select m.user_id,p.display_name,i.dish_id,i.quantity,d.name,d.price_paise
 from group_members m join profiles p on m.user_id=p.user_id
 left join group_items i on m.user_id=i.user_id and m.group_id=i.group_id left join dishes d on i.dish_id=d.id
 where m.group_id=$1 order by m.joined_at,m.user_id,i.dish_id`,
      [g.id],
    )
  ).rows
  const members = new Map<string, Group['members'][number]>()
  const sums = new Map<string, number>()
  let total = 0
  for (const row of rows) {
    if (!members.has(row.user_id))
      members.set(row.user_id, {
        name: row.display_name,
        me: row.user_id === user,
        host: row.user_id === g.host_id,
        subtotal: 0,
        items: [],
      })
    const member = members.get(row.user_id)!
    if (row.dish_id) {
      const amount = row.quantity * row.price_paise
      total += amount
      sums.set(row.user_id, (sums.get(row.user_id) ?? 0) + amount)
      member.subtotal = rupees(sums.get(row.user_id)!)
      member.items.push({
        dish_id: row.dish_id,
        name: row.name,
        quantity: row.quantity,
        unit_price: rupees(row.price_paise),
        line_total: rupees(amount),
      })
    }
  }
  const { id, restaurant_id, restaurant_name, city, status } = g
  return {
    id,
    restaurant_id,
    restaurant_name,
    city,
    status,
    host: user === g.host_id,
    total: rupees(total),
    members: [...members.values()],
  }
}
const create = z.strictObject({ restaurant_id: z.string().regex(/^R\d{3}$/) })
const join = z.strictObject({ token: z.string().regex(/^[\w-]{43}$/) })
const update = z.strictObject({
  dish_id: z.string().regex(/^D\d{4}$/),
  quantity: z.int().min(0).max(50),
})
const action = z.enum(['invite', 'items', 'collect', 'reopen', 'close'])
export function groupRoutes(app: Express) {
  app.get('/api/groups', async (req, res) => {
    const { user } = await authenticate(req)
    res.json({
      groups: await tx(async (db) => {
        const groups = (
          await db.query<Meta>(
            selectGroup +
              ` join group_members m on m.group_id=g.id where m.user_id=$1 and g.status in ('OPEN','LOCKED') order by g.created_at desc limit 20`,
            [user],
          )
        ).rows
        const list: Group[] = []
        for (const g of groups) list.push(await summary(db, user, g))
        return list
      }),
    })
  })
  app.get('/api/groups/:id', async (req, res) => {
    const { user } = await authenticate(req)
    const id = z.uuid().parse(req.params.id)
    res.json({ group: await tx(async (db) => summary(db, user, await memberGroup(db, user, id))) })
  })
  app.post('/api/groups', async (req, res) => {
    const { user } = await authenticate(req)
    const { restaurant_id } = create.parse(req.body)
    const invite = secret()
    const group = await tx(async (db) => {
      const p = await profile(db, user, true)
      const place = (
        await db.query('select is_open from restaurants where city=$1 and id=$2', [
          p.city,
          restaurant_id,
        ])
      ).rows[0]
      if (!place?.is_open) reject('RESTAURANT_CLOSED', 'Pick an open restaurant in your city.')
      const id = (
        await db.query(
          "insert into group_orders(host_id,restaurant_id,invite_hash,expires_at) values($1,$2,$3,now()+interval '30 minutes') returning id",
          [user, restaurant_id, hash(invite)],
        )
      ).rows[0].id
      await db.query('insert into group_members(group_id,user_id) values($1,$2)', [id, user])
      return summary(db, user, await memberGroup(db, user, id))
    })
    res.json({ group, invite })
  })
  app.post('/api/groups/join', async (req, res) => {
    const { user } = await authenticate(req)
    const { token } = join.parse(req.body)
    const group = await tx(async (db) => {
      const p = await profile(db, user, true)
      const g = (
        await db.query<Meta>(
          selectGroup +
            " where g.invite_hash=$1 and g.expires_at>clock_timestamp() and g.status='OPEN' for update of g",
          [hash(token)],
        )
      ).rows[0]
      if (!g) reject('INVITE_INVALID', 'This invitation has expired or the group is closed.', 404)
      if (p.city !== g.city)
        reject(
          'CITY_MISMATCH',
          'This group is in ' + g.city + '. Update your delivery city before joining.',
        )
      const n = await db.query('select user_id from group_members where group_id=$1', [g.id])
      if (n.rows.length >= 12 && !n.rows.some((m) => m.user_id === user))
        reject('GROUP_FULL', 'A group can have up to 12 people.')
      await db.query(
        'insert into group_members(group_id,user_id) values($1,$2) on conflict do nothing',
        [g.id, user],
      )
      return summary(db, user, g)
    })
    res.json({ group })
  })
  app.post('/api/groups/:id/:action', async (req, res) => {
    const { user } = await authenticate(req)
    const id = z.uuid().parse(req.params.id)
    const op = action.parse(req.params.action)
    const item = op === 'items' ? update.parse(req.body) : undefined
    if (!item) z.strictObject({}).parse(req.body)
    const result = await tx(async (db) => {
      const p = await profile(db, user, true)
      const g = await memberGroup(db, user, id, true)
      if (!item && g.host_id !== user) reject('FORBIDDEN', 'Only the host can do that.', 403)
      if (g.status !== 'OPEN' && !(g.status === 'LOCKED' && op === 'reopen'))
        reject('GROUP_LOCKED', 'The group is no longer taking edits.')
      const ctx = { db, user, p }
      let invite: string | undefined
      if (item) {
        if (item.quantity === 0)
          await db.query('delete from group_items where group_id=$1 and user_id=$2 and dish_id=$3', [
            id,
            user,
            item.dish_id,
          ])
        else {
          const eligible = await db.query('select 1 from dishes where id=$1 and restaurant_id=$2', [
            item.dish_id,
            g.restaurant_id,
          ])
          if (!eligible.rowCount) reject('CART_RESTAURANT_CONFLICT', 'Choose from the shared menu.')
          await db.query(
            `insert into group_items(group_id,user_id,dish_id,quantity) values($1,$2,$3,$4)
 on conflict(group_id,user_id,dish_id) do update set quantity=$4`,
            [id, user, item.dish_id, item.quantity],
          )
          await checkMember(db, id, user, p, g.restaurant_id)
        }
      } else if (op === 'invite') {
        invite = secret()
        await db.query(
          "update group_orders set invite_hash=$2,expires_at=now()+interval '30 minutes' where id=$1",
          [id, hash(invite)],
        )
      } else if (op === 'close') {
        await db.query("update group_orders set status='CLOSED',invite_hash=null where id=$1", [id])
      } else if (op === 'collect') {
        const current = await edit(ctx, 'view_cart', {})
        if (current.cart?.items.length)
          reject(
            'CART_RESTAURANT_CONFLICT',
            'Your personal cart must be empty before collecting this group.',
          )
        const { quantities } = await checkGroup(db, id, user, g.restaurant_id)
        if (!quantities.size) reject('CART_EMPTY', 'Add a dish to the group first.')
        for (const [dish_id, quantity] of quantities)
          await edit(ctx, 'add_to_cart', { dish_id, quantity })
        await db.query("update group_orders set status='LOCKED',invite_hash=null where id=$1", [id])
        await db.query('update carts set group_id=$1 where user_id=$2', [id, user])
      } else if (op === 'reopen') {
        const attached = await db.query('select 1 from carts where user_id=$1 and group_id=$2', [
          user,
          id,
        ])
        if (!attached.rowCount) reject('GROUP_LOCKED', 'No active checkout found.')
        await edit(ctx, 'clear_cart', {})
      }
      return { group: await summary(db, user, await memberGroup(db, user, id)), invite }
    })
    res.json(result)
  })
}
