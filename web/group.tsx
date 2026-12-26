import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Copy,
  Link2,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
  UsersRound,
} from 'lucide-react'
import type { Group } from '../shared/group'
import type { Dish, Match, Profile } from '../shared/types'
import { api, diets, explain, money, tool } from './api'
import { CuisinePhoto } from './art'
import { Dishes } from './commerce'
import './group.css'

type Props = {
  profile: Profile
  attachedId?: string
  joining?: string
  clearInvite: () => void
  preferences: () => void
  refreshCart: () => void
  preview: () => void
}
type Update = { group: Group; invite?: string }
const labels = {
  OPEN: 'Choosing dishes',
  LOCKED: 'In review',
  ORDERED: 'Order placed',
  CLOSED: 'Closed',
}

export function inviteFromUrl() {
  const match = location.hash.match(/^#join=([\w-]{43})$/)
  if (!match) return
  window.history.replaceState(window.history.state, '', location.pathname + location.search)
  return match[1]
}

function Invitation({ token }: { token: string }) {
  const link = location.origin + '/#join=' + token
  const [status, setStatus] = useState('')
  const input = useRef<HTMLInputElement>(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setStatus('Copied')
    } catch {
      input.current?.select()
      setStatus('Select the link and copy it manually.')
    }
  }
  return (
    <div>
      <label>
        Invite link
        <span className="row copy">
          <input
            ref={input}
            aria-label="Invite link"
            value={link}
            readOnly
            onFocus={(e) => e.target.select()}
          />
          <button className="icon" type="button" aria-label="Copy invite link" onClick={copy}>
            {status === 'Copied' ? <Check size={18} /> : <Copy size={18} />}
          </button>
        </span>
      </label>
      <small role="status">
        {status || 'Anyone with this link can join for 30 minutes. Share it privately.'}
      </small>
    </div>
  )
}

function Picker({ choose, busy }: { choose: (path: string, body?: object) => void; busy: boolean }) {
  const [groups, setGroups] = useState<Group[]>()
  const [venues, setVenues] = useState<Match[]>([])
  const [filter, setFilter] = useState('')
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    setError('')
    Promise.all([api<{ groups: Group[] }>('groups'), tool('search_restaurants', { limit: 25 })])
      .then(([list, options]) => {
        if (!active) return
        setGroups(list.groups.filter((g) => g.status === 'OPEN' || g.status === 'LOCKED'))
        setVenues(options.restaurants ?? [])
      })
      .catch((e) => {
        if (active) setError(explain(e))
      })
    return () => {
      active = false
    }
  }, [retry])
  if (error)
    return (
      <>
        <p role="alert">{error}</p>
        <button className="quiet" onClick={() => setRetry((n) => n + 1)}>
          Retry
        </button>
      </>
    )
  if (!groups) return <div className="skeleton" role="status" aria-label="Loading groups" />
  const shown = venues.filter((r) =>
    (r.name + ' ' + r.cuisine).toLowerCase().includes(filter.trim().toLowerCase()),
  )
  return (
    <>
      {groups.length > 0 && (
        <>
          <h3>Pick up where you left off</h3>
          {groups.map((group) => (
            <button
              key={group.id}
              className="restaurant"
              disabled={busy}
              onClick={() => choose('groups/' + group.id)}
            >
              <UsersRound size={18} />
              <span>
                <strong>{group.restaurant_name}</strong>
                <small>
                  {group.host ? 'Hosting' : 'Joined'} · {labels[group.status]} · {money(group.total)}
                </small>
              </span>
              <ChevronRight size={18} />
            </button>
          ))}
        </>
      )}
      <section className="stack">
        <h3>Start a group order</h3>
        <p>
          Pick one restaurant for everyone. Invite friends to add their own dishes, then review the total
          and confirm as host.
        </p>
        <input
          type="search"
          aria-label="Filter group restaurants"
          placeholder="Restaurant or cuisine"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {shown.map((r) => (
          <button
            key={r.restaurant_id}
            className="restaurant"
            disabled={busy}
            onClick={() => choose('groups', { restaurant_id: r.restaurant_id })}
            aria-label={'Start a group at ' + r.name}
          >
            <CuisinePhoto dish={r.matching_dishes[0]} />
            <span>
              <strong>{r.name}</strong>
              <small>
                {r.cuisine} · {r.city}
              </small>
            </span>
            <Plus size={18} />
          </button>
        ))}
        {!shown.length && (
          <p>No matching restaurants. Check your preferences or try a different cuisine.</p>
        )}
      </section>
    </>
  )
}

export function GroupOrder({
  joining,
  clearInvite,
  profile,
  preferences,
  preview,
  refreshCart,
  attachedId,
}: Props) {
  const [group, setGroup] = useState<Group>()
  const [invite, setInvite] = useState('')
  const [menu, setMenu] = useState<Dish[]>()
  const [error, setError] = useState('')
  const [paused, setPaused] = useState(false)
  const [busy, setBusy] = useState(false)
  const revision = useRef(0)
  const open = group?.status === 'OPEN'
  const id = group?.id
  const status = group?.status
  const anchor = useRef<HTMLDivElement>(null)
  const jump = () => anchor.current?.closest('dialog')?.scrollTo(0, 0)
  useEffect(() => {
    if (attachedId && !joining) void move('groups/' + attachedId)
  }, [attachedId])
  useEffect(() => {
    if (!id || !(status === 'OPEN' || status === 'LOCKED')) return
    let active = true,
      fetching = false
    const timer = setInterval(async () => {
      if (busy || fetching || document.hidden) return
      fetching = true
      const time = revision.current
      try {
        const next = await api<Update>('groups/' + id)
        if (active && time === revision.current) {
          setGroup(next.group)
          setPaused(false)
          if (next.group.status !== 'OPEN') {
            setMenu(undefined)
            setInvite('')
          }
        }
      } catch {
        if (active) setPaused(true)
      } finally {
        fetching = false
      }
    }, 2500)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [id, status, busy])

  async function move(path: string, body?: object) {
    if (busy) return
    revision.current++
    setBusy(true)
    setError('')
    try {
      const result = await api<Update>(path, body)
      if (!anchor.current) {
        if (/\/(?:collect|reopen)$/.test(path)) refreshCart()
        return
      }
      setGroup(result.group)
      if (result.invite) setInvite(result.invite)
      if (result.group.status !== 'OPEN') setInvite('')
      if (joining) clearInvite()
      setMenu(undefined)
      setPaused(false)
      if (path.endsWith('/collect')) preview()
      if (/\/(?:close|reopen)$/.test(path)) refreshCart()
      if (!path.endsWith('/items') || menu) jump()
    } catch (e) {
      setError(explain(e))
      jump()
    } finally {
      setBusy(false)
    }
  }
  const post = (action: string, body: object = {}) => move('groups/' + id + '/' + action, body)
  const quantity = (dish_id: string, quantity: number) => post('items', { dish_id, quantity })
  async function chooseDishes() {
    if (!group || busy) return
    setBusy(true)
    setError('')
    try {
      const r = await tool('get_menu', { restaurant_id: group.restaurant_id })
      setMenu(r.dishes?.filter((d) => d.eligible) ?? [])
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
      jump()
    }
  }
  function back() {
    revision.current++
    if (menu) setMenu(undefined)
    else {
      setGroup(undefined)
      setInvite('')
    }
    setError('')
    setPaused(false)
    jump()
  }
  const me = group?.members.find((m) => m.me)
  return (
    <section ref={anchor} className="stack group-order" aria-busy={busy}>
      {error && (
        <p role="alert" className="note">
          {error}
        </p>
      )}
      {paused && (
        <p role="status" className="note">
          Updates paused. Reconnecting…
        </p>
      )}
      {joining ? (
        <div className="stack">
          <h3>Join a group meal?</h3>
          <p>
            Everyone in this group can see your name, dishes and subtotal. Only the host can place the
            order.
          </p>
          <div className="group-profile">
            <strong>{profile.display_name}</strong>
            <p>
              {profile.city} · {diets[profile.diet]}
            </p>
            <button className="link" onClick={preferences} disabled={busy}>
              Edit preferences before joining
            </button>
          </div>
          <button
            className="primary"
            disabled={busy}
            onClick={() => move('groups/join', { token: joining })}
          >
            <UsersRound size={19} />
            Join group
          </button>
          <button className="link" disabled={busy} onClick={clearInvite}>
            Skip invitation
          </button>
        </div>
      ) : !group ? (
        busy ? (
          <div className="skeleton" role="status" aria-label="Opening group" />
        ) : (
          <Picker busy={busy} choose={move} />
        )
      ) : (
        <>
          <div className="line">
            <button className="link" disabled={busy} onClick={back}>
              <ArrowLeft size={16} />
              {menu ? 'Back to group' : 'All groups'}
            </button>
            <small className="row">
              {open && !paused && <i className="live" />}
              {labels[group.status]}
            </small>
          </div>
          <div>
            <h3>{group.restaurant_name}</h3>
            <p className="subtle">
              {group.city} · {group.members.length} {group.members.length === 1 ? 'person' : 'people'} ·{' '}
              {group.host ? 'You’re hosting' : 'The host will review and place the order'}
            </p>
          </div>
          {menu && open ? (
            <>
              {menu.length ? (
                <Dishes
                  inside
                  dishes={menu}
                  busy={busy}
                  add={(d) =>
                    quantity(
                      d.dish_id,
                      1 + (me?.items.find((i) => i.dish_id === d.dish_id)?.quantity ?? 0),
                    )
                  }
                />
              ) : (
                <p>No eligible dishes here. Check your preferences.</p>
              )}
            </>
          ) : (
            <>
              {open &&
                group.host &&
                (invite ? (
                  <Invitation key={invite} token={invite} />
                ) : (
                  <button
                    className="quiet"
                    disabled={busy}
                    onClick={() => {
                      if (confirm('Replace the previous invitation with a new 30-minute link?'))
                        void post('invite')
                    }}
                  >
                    <Link2 size={18} />
                    Create a new invite link
                  </button>
                ))}
              <div className="group-ticket">
                {group.members.map((member, index) => (
                  <div key={index} className="group-person">
                    <div className="line">
                      <strong>
                        {member.name}
                        {member.me ? ' (you)' : ''}
                        {member.host ? ' · Host' : ''}
                      </strong>
                      <b>{money(member.subtotal)}</b>
                    </div>
                    {!member.items.length && <small>No dishes yet</small>}
                    {member.items.map((item) => (
                      <div key={item.dish_id} className="line group-item">
                        <span>
                          {member.me && open ? '' : item.quantity + ' × '}
                          {item.name}
                          <small>{money(item.unit_price)} each</small>
                        </span>
                        {member.me && open ? (
                          <div className="quantity">
                            <button
                              className="icon"
                              disabled={busy}
                              aria-label={(item.quantity === 1 ? 'Remove ' : 'Decrease ') + item.name}
                              onClick={() => quantity(item.dish_id, item.quantity - 1)}
                            >
                              {item.quantity === 1 ? <Trash2 size={16} /> : <Minus size={16} />}
                            </button>
                            <b>{item.quantity}</b>
                            <button
                              className="icon"
                              disabled={busy || item.quantity >= 50}
                              aria-label={'Increase ' + item.name}
                              onClick={() => quantity(item.dish_id, item.quantity + 1)}
                            >
                              <Plus size={16} />
                            </button>
                          </div>
                        ) : (
                          <b>{money(item.line_total)}</b>
                        )}
                      </div>
                    ))}
                  </div>
                ))}
                <div className="line total" aria-live="polite">
                  <strong>Group total</strong>
                  <b>{money(group.total)}</b>
                </div>
              </div>
              {open && (
                <button
                  className={group.total && group.host ? 'quiet' : 'primary'}
                  disabled={busy}
                  onClick={chooseDishes}
                >
                  <Plus size={18} />
                  Add my dishes
                </button>
              )}
              {status === 'LOCKED' && <p>Changes are paused while the host reviews the order.</p>}
              {group.host && open && group.total > 0 && (
                <>
                  <button className="primary" disabled={busy} onClick={() => post('collect')}>
                    <ShoppingBag size={18} />
                    Review group order · {money(group.total)}
                  </button>
                  <small>
                    Freezes edits and moves these dishes to your empty cart. Saved preferences for you
                    and your guests apply. Chat-only requests don’t carry over. You’ll confirm
                    separately.
                  </small>
                </>
              )}
              {group.host && status === 'LOCKED' && (
                <>
                  <button className="primary" disabled={busy} onClick={preview}>
                    View checkout preview
                  </button>
                  <button
                    className="quiet"
                    disabled={busy}
                    onClick={() => {
                      if (confirm('Clear the group checkout and let everyone edit again?'))
                        void post('reopen')
                    }}
                  >
                    Reopen for edits
                  </button>
                </>
              )}
              {group.host && open && (
                <button
                  className="link"
                  disabled={busy}
                  onClick={() => {
                    if (confirm('Close this draft for everyone?')) void post('close')
                  }}
                >
                  Close group
                </button>
              )}
            </>
          )}
        </>
      )}
    </section>
  )
}
