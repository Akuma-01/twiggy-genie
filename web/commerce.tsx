import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Clock3,
  Flame,
  MapPin,
  Minus,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  Star,
  Store,
  Trash2,
} from 'lucide-react'
import type { Cart, Dish, Item, Match, Order, Preview, Profile, Status } from '../shared/types'
import { diets, explain, list, money, time, tool } from './api'
import { CuisinePhoto, EmptyBag } from './art'

type Picks = { add: (dish: Dish) => void; busy: boolean; menu?: (id: string) => void }
export function Dishes({
  dishes,
  add,
  busy,
  menu,
  inside = false,
}: { dishes: Dish[]; inside?: boolean } & Picks) {
  return (
    <div className="dish-list">
      {dishes.map((d) => (
        <article key={d.dish_id} className="dish">
          <div className="dish-info">
            <div className="row tags">
              <span className={'indicator ' + d.veg_type} title={d.veg_type} />
              {d.veg_type === 'veg' ? 'Veg' : d.veg_type === 'egg' ? 'Egg' : 'Non-veg'}
              {d.jain_friendly ? ' · Jain' : ''}
              <span className="rating">
                <Star size={13} fill="currentColor" />
                {d.rating.toFixed(1)}
              </span>
              <span className="row">
                <Clock3 size={13} />
                {d.eta_minutes} min
              </span>
            </div>
            <h4>{d.name}</h4>
            {!inside && menu && (
              <button className="restaurant-link" disabled={busy} onClick={() => menu(d.restaurant_id)}>
                {d.restaurant_name}
                <ChevronRight size={13} />
              </button>
            )}
            <p className="subtle">
              {d.allergens.length ? 'Contains ' + list(d.allergens) : 'No allergens listed'}
            </p>
            <div className="row price">
              <strong>{money(d.price)}</strong>
              <span className="row">
                <Flame size={14} />
                Spice {d.spice_level}/5
              </span>
            </div>
            {!d.eligible && <small className="warning">{d.warnings.join(' · ') || 'Unavailable'}</small>}
          </div>
          <div className="dish-visual">
            <CuisinePhoto dish={d} />
            <button
              className="add"
              disabled={busy || !d.eligible}
              aria-label={'Add ' + d.name}
              onClick={() => add(d)}
            >
              <Plus size={16} />
              Add
            </button>
          </div>
        </article>
      ))}
      {dishes.length > 0 && (
        <small className="subtle">
          Images are illustrative. Check with the restaurant about cross-contact.
        </small>
      )}
    </div>
  )
}

export function Browse({ initialId, picks }: { initialId?: string; picks: Picks }) {
  const [id, setId] = useState(initialId)
  const [search, setSearch] = useState(''),
    [term, setTerm] = useState(''),
    [restaurants, setRestaurants] = useState<Match[]>([]),
    [dishes, setDishes] = useState<Dish[]>([])
  const [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [title, setTitle] = useState(''),
    [retry, setRetry] = useState(0)
  const [sort, setSort] = useState('recommended')
  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    const request = id
      ? tool('get_menu', { restaurant_id: id })
      : tool('search_restaurants', { ...(term ? { query: term } : {}), sort, limit: 25 })
    request
      .then((r) => {
        if (!active) return
        if (id) {
          setDishes(r.dishes ?? [])
          setTitle(r.restaurant?.name ?? 'Menu')
        } else setRestaurants(r.restaurants ?? [])
      })
      .catch((e) => {
        if (active) setError(explain(e))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [id, term, sort, retry])
  return (
    <section className="stack">
      {id ? (
        <button className="link" onClick={() => setId(undefined)}>
          <ArrowLeft size={16} />
          All restaurants
        </button>
      ) : (
        <>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              setTerm(search.trim())
              setRetry((n) => n + 1)
            }}
          >
            <input
              aria-label="Search menus"
              type="search"
              maxLength={90}
              placeholder="Dish, restaurant or cuisine"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button className="icon primary" aria-label="Find food">
              <Search size={20} />
            </button>
          </form>
          <select aria-label="Sort restaurants" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="recommended">Recommended for you</option>
            <option value="price">Lowest price</option>
            <option value="eta">Quickest delivery</option>
            <option value="rating">Highest rating</option>
          </select>
          <p className="subtle">
            Menus use your saved preferences. Genie checks any extra chat requests when you add a dish.
          </p>
        </>
      )}
      {loading ? (
        <div className="skeleton" role="status" aria-label="Fetching menus" />
      ) : error ? (
        <>
          <p role="alert">{error}</p>
          <button className="quiet" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </button>
        </>
      ) : id ? (
        <>
          <h3>{title}</h3>
          <Dishes {...picks} inside dishes={dishes} />
          {!dishes.length && <p>No matching dishes here.</p>}
        </>
      ) : (
        <>
          {restaurants.map((r) => (
            <button key={r.restaurant_id} className="restaurant" onClick={() => setId(r.restaurant_id)}>
              <CuisinePhoto dish={r.matching_dishes[0]} />
              <span>
                <strong>{r.name}</strong>
                <small>{r.cuisine}</small>
                <small>
                  <Star size={14} fill="currentColor" /> {r.rating.toFixed(1)} · {r.eta_minutes} min
                </small>
              </span>
              <ChevronRight size={18} />
            </button>
          ))}
          {restaurants.length === 0 && <p>No matching restaurants. Try another dish or cuisine.</p>}
        </>
      )}
    </section>
  )
}

export function Basket({
  cart,
  busy,
  mutate,
  preview,
  groupOrder,
  browse,
  profile,
  edit,
}: {
  cart: Cart | null
  busy: boolean
  mutate: (item?: Item, n?: number) => void
  preview: () => void
  groupOrder: () => void
  browse: () => void
  profile: Profile | null
  edit: () => void
}) {
  return (
    <section className="cart-panel">
      <h2>
        <ShoppingBag size={22} />
        Your cart
        {!cart?.group_id && Boolean(cart?.items.length) && (
          <button
            className="link"
            disabled={busy}
            onClick={() => {
              if (confirm('Clear every item from your cart?')) mutate()
            }}
          >
            Clear
          </button>
        )}
      </h2>
      {!cart?.items.length ? (
        <div className="empty">
          <EmptyBag />
          <h3>Your cart is empty</h3>
          <p>Ask Genie for ideas or pick a dish from a local menu.</p>
          <button className="link" onClick={browse} disabled={busy}>
            Browse restaurants <ArrowRight size={16} />
          </button>
        </div>
      ) : (
        <>
          <div className="cart-lines">
            <h3>{cart.restaurant?.name}</h3>
            <p className="row subtle">
              <Clock3 size={15} /> {cart.eta_minutes} min delivery
            </p>
            {cart.items.map((i) => (
              <div className="cart-item" key={i.dish_id}>
                <div className="line">
                  <strong>{i.name}</strong>
                  <b>{money(i.line_total)}</b>
                </div>
                <div className="line">
                  <small>{money(i.unit_price)} each</small>
                  {cart.group_id ? (
                    <span>Qty {i.quantity}</span>
                  ) : (
                    <div className="quantity">
                      <button
                        className="icon"
                        disabled={busy}
                        onClick={() => mutate(i, i.quantity - 1)}
                        aria-label={(i.quantity === 1 ? 'Remove ' : 'Decrease ') + i.name}
                      >
                        {i.quantity === 1 ? <Trash2 size={16} /> : <Minus size={16} />}
                      </button>
                      <b>{i.quantity}</b>
                      <button
                        className="icon"
                        disabled={busy}
                        onClick={() => mutate(i, i.quantity + 1)}
                        aria-label={'Increase ' + i.name}
                      >
                        <Plus size={16} />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {cart.group_id && (
              <button className="link" onClick={groupOrder} disabled={busy}>
                Open group order to change dishes
              </button>
            )}
            {cart.warnings.map((w) => (
              <p className="note" key={w}>
                {w}
              </p>
            ))}
          </div>
          <div className="cart-bottom stack">
            <div className="line total">
              <strong>Total</strong>
              <b>{money(cart.total)}</b>
            </div>
            {cart.budget !== null && (
              <small className="subtle">
                {money(cart.remaining_budget ?? 0)} left of {money(cart.budget)}
              </small>
            )}
            <button className="primary" onClick={preview} disabled={busy}>
              Preview order
              <ArrowRight size={18} />
            </button>
          </div>
        </>
      )}
      <button className="safety" disabled={busy} onClick={edit}>
        <ShieldCheck size={21} />
        <span>
          <strong>{diets[profile?.diet ?? 'veg']}</strong>
          <small>
            {profile?.allergens.length ? 'Avoid ' + list(profile.allergens) : 'No allergens selected'}
          </small>
          {profile?.budget != null && <small>{money(profile.budget)} order budget</small>}
        </span>
        <ChevronRight size={17} />
      </button>
    </section>
  )
}

function Summary({ data }: { data: Order | Cart }) {
  return (
    <>
      <h4 className="row">
        <Store size={18} />
        {data.restaurant?.name}
      </h4>
      {data.items.map((i) => (
        <div key={i.dish_id} className="line">
          <span>
            {i.quantity} × {i.name} <small>({money(i.unit_price)} each)</small>
          </span>
          <b>{money(i.line_total)}</b>
        </div>
      ))}
      <div className="line total">
        <strong>Total</strong>
        <b>{money(data.total)}</b>
      </div>
    </>
  )
}

export function Checkout({
  preview: p,
  current,
  busy,
  send,
}: {
  preview: Preview
  current: boolean
  busy: boolean
  send: (message: string) => void
}) {
  const [expired, setExpired] = useState(() => Date.parse(p.expires_at) <= Date.now())
  useEffect(() => {
    if (!current) return
    const timer = setTimeout(() => setExpired(true), Math.max(0, Date.parse(p.expires_at) - Date.now()))
    return () => clearTimeout(timer)
  }, [p.expires_at, current])
  return (
    <section className={'receipt stack ' + (p.stage === 2 ? 'additional' : '')}>
      <h3>{p.stage === 2 ? 'Confirm high-value order' : 'Review your order'}</h3>
      <Summary data={p.cart} />
      <p className="row">
        <MapPin size={16} />
        {p.address}
      </p>
      <p className="row">
        <Clock3 size={16} />
        About {p.cart.eta_minutes} min
      </p>
      <p className="row">
        <ShieldCheck size={16} />
        {diets[p.diet]}
        {p.allergens.length ? ' · Excluding listed ' + list(p.allergens) : ''}
      </p>
      {p.cart.budget !== null && <p>Within your {money(p.cart.budget)} budget</p>}
      {p.cart.warnings.map((w) => (
        <p className="note" key={w}>
          {w}
        </p>
      ))}
      {p.requires_additional_confirmation && (
        <p className="note">Orders above ₹2,000 need two confirmations. This is step {p.stage} of 2.</p>
      )}
      {current ? (
        expired ? (
          <button className="quiet" disabled={busy} onClick={() => send('preview order')}>
            Expired · Preview again
          </button>
        ) : (
          <>
            <small>Simulated order · Confirm by {time(p.expires_at)} IST</small>
            <div className="row actions">
              <button className="quiet" disabled={busy} onClick={() => send("don't order yet")}>
                Cancel
              </button>
              <button className="primary" disabled={busy} onClick={() => send('yes, confirm')}>
                {p.stage === 2
                  ? 'Confirm again'
                  : p.requires_additional_confirmation
                    ? 'Continue'
                    : 'Confirm order'}{' '}
                · {money(p.cart.total)}
              </button>
            </div>
          </>
        )
      ) : (
        <small>Past preview</small>
      )}
    </section>
  )
}

export const statuses: Record<Status, string> = {
  PLACED: 'Order placed',
  ACCEPTED: 'Accepted',
  PREPARING: 'Preparing',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
}
export function Tracking({
  order: o,
  busy,
  cancel,
}: {
  order: Order
  busy: boolean
  cancel: (o: Order) => void
}) {
  return (
    <section className="receipt stack">
      <h3 role="status">{statuses[o.status]}</h3>
      <small>
        {time(o.created_at, true)} IST · Order {o.order_id.slice(0, 8)}
      </small>
      <Summary data={o} />
      <p className="row">
        <MapPin size={16} />
        {o.address}
      </p>
      <ol className="timeline">
        {o.timeline.map((s) => (
          <li key={s.status}>
            <Check size={16} />
            {statuses[s.status]}
            <time>{time(s.at)}</time>
          </li>
        ))}
      </ol>
      {!['CANCELLED', 'DELIVERED'].includes(o.status) && (
        <small>Estimated arrival {time(o.estimated_delivery_at)} IST · Simulated tracking</small>
      )}
      {o.cancellable && (
        <button
          className="quiet"
          disabled={busy}
          onClick={() => {
            if (confirm('Cancel this order from ' + o.restaurant.name + '?')) cancel(o)
          }}
        >
          Cancel order
        </button>
      )}
    </section>
  )
}
