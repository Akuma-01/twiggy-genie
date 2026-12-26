import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ChevronDown,
  ChevronRight,
  CircleUserRound,
  ClipboardList,
  LogIn,
  MapPin,
  Menu,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Plus,
  RefreshCcw,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Store,
  UsersRound,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import '@fontsource-variable/plus-jakarta-sans'
import './style.css'
import type { Cart, Dish, Item, Order, Profile, Trace, Turn } from '../shared/types'
import { api, chat, explain, RequestError, tool } from './api'
import { Brand } from './art'
import { GroupOrder, inviteFromUrl } from './group'
import { Account, Connection } from './account'
import { Basket, Browse, Checkout, Dishes, Tracking, statuses } from './commerce'
import { Composer, LoadingReply, PlayReply, TraceList, Welcome } from './conversation'

const titles = {
  login: 'Welcome back',
  signup: 'Create your account',
  profile: 'Your preferences',
  connection: 'Connect via MCP',
  browse: 'Browse restaurants',
  orders: 'Your orders',
  nav: 'Navigation',
  cart: 'Your cart',
  group: 'Group order',
}
type Pane = keyof typeof titles
type HistoryEntry = { title: string; conversation_id: string; updated_at: string }
type Draft = { message: string; text: string; name: string; traces: Trace[] }

function Dialog({
  pane,
  close,
  children,
  notice,
}: {
  pane: Pane
  close: () => void
  children: ReactNode
  notice: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={'dialog ' + pane}
      aria-label={titles[pane]}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialog-content">
        <header>
          <h2>{titles[pane]}</h2>
          <button className="icon" onClick={close} aria-label="Close">
            <X size={21} />
          </button>
        </header>
        {notice && (
          <div role="status" className="note">
            {notice}
          </div>
        )}
        {children}
      </div>
    </dialog>
  )
}

function App() {
  const [profile, setProfile] = useState<Profile | null>(null),
    [cart, setCart] = useState<Cart | null>(null)
  const [orders, setOrders] = useState<Order[]>([]),
    [turns, setTurns] = useState<Turn[]>([]),
    [history, setHistory] = useState<HistoryEntry[]>([])
  const [pane, setPane] = useState<Pane | null>(null),
    [restaurant, setRestaurant] = useState<string>()
  const [attachedGroupId, setAttachedGroupId] = useState<string>()
  const [invitation, setInvitation] = useState(inviteFromUrl)
  const [busy, setBusy] = useState(true),
    [collapsed, setCollapsed] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('')
  const [draft, setDraft] = useState<Draft>(),
    [input, setInput] = useState('')
  const [read, setRead] = useState(false),
    [speaking, setSpeaking] = useState('')
  const [streamDown, setStreamDown] = useState(false)
  const thread = useRef<HTMLDivElement>(null)
  const last = turns.at(-1)
  const account = profile?.account_type === 'user'
  const activeOrder = orders.find((o) => !['DELIVERED', 'CANCELLED'].includes(o.status))
  const counter = cart?.items.reduce((sum, i) => sum + i.quantity, 0) ?? 0
  const locked = useRef(false)
  const currentUser = useRef(0)

  function speak(text: string) {
    if (!('speechSynthesis' in window)) {
      setNotice('This browser does not support reading aloud.')
      return
    }
    speechSynthesis.cancel()
    setSpeaking('')
    if (!text) return
    const voice = new SpeechSynthesisUtterance(text)
    voice.lang = 'en-IN'
    voice.onend = () => setSpeaking('')
    voice.onerror = (e) => {
      if (!['canceled', 'interrupted'].includes(e.error)) {
        setSpeaking('')
        setNotice('Audio unavailable. Read the reply in chat.')
      }
    }
    setSpeaking(text)
    speechSynthesis.speak(voice)
  }

  async function hydrate(restore = false) {
    const generation = currentUser.current
    const [cartData, orderData, historyData] = await Promise.all([
      tool('view_cart'),
      tool('get_order_history'),
      api<{ conversations: HistoryEntry[] }>('conversations'),
    ])
    if (generation !== currentUser.current) return
    setCart(cartData.cart ?? null)
    setOrders(orderData.orders ?? [])
    setHistory(historyData.conversations)
    if (restore && historyData.conversations[0])
      await openConversation(historyData.conversations[0].conversation_id)
  }
  function clearAccount() {
    currentUser.current++
    setProfile(null)
    setCart(null)
    setOrders([])
    setHistory([])
    setPane(null)
    setTurns([])
    setInput('')
    setDraft(undefined)
    setNotice('')
    setRead(false)
    setSpeaking('')
    window.speechSynthesis?.cancel()
  }
  async function work(fn: () => Promise<void>) {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn()
    } catch (e) {
      if (e instanceof RequestError && e.code === 'UNAUTHORIZED') clearAccount()
      setError(explain(e))
    } finally {
      setBusy(false)
      locked.current = false
    }
  }
  async function init() {
    const data = await api<{ profile: Profile | null }>('profile')
    setProfile(data.profile)
    if (data.profile) await hydrate(true)
    if (invitation) {
      if (!data.profile) await ensureSession()
      setPane('group')
    }
  }
  useEffect(() => {
    void work(init)
  }, [])
  useEffect(() => {
    const acceptLink = () => {
      const token = inviteFromUrl()
      if (token) {
        setInvitation(token)
        show('group')
      }
    }
    window.addEventListener('hashchange', acceptLink)
    return () => window.removeEventListener('hashchange', acceptLink)
  })
  useEffect(() => {
    if (!profile) return
    const generation = currentUser.current
    const events = new EventSource('/api/events')
    const refresh = () => {
      if (!document.hidden && !locked.current) void hydrate().catch((e) => setError(explain(e)))
    }
    const fallback = setInterval(refresh, 30000)
    const sync = (e: MessageEvent<string>) => {
      const { order } = JSON.parse(e.data) as { order?: Order }
      if (!order || generation !== currentUser.current) return
      setOrders((known) => [order, ...known.filter((o) => o.order_id !== order.order_id)])
      setNotice(order.restaurant.name + ' · ' + statuses[order.status])
    }
    events.onmessage = sync
    events.onerror = () => setStreamDown(true)
    events.onopen = () => {
      setStreamDown(false)
      refresh()
    }
    document.addEventListener('visibilitychange', refresh)
    return () => {
      events.close()
      clearInterval(fallback)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [profile])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 4500)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    const el = thread.current
    if (!el) return
    if (draft || !last) {
      el.scrollTop = draft ? el.scrollHeight : 0
      return
    }
    const latest = el.lastElementChild as HTMLElement
    if (latest) el.scrollTop = last.dishes?.length ? latest.offsetTop - 16 : el.scrollHeight
  }, [last, draft])
  async function ensureSession() {
    if (profile) return
    const r = await api<{ profile: Profile }>('auth/guest', {})
    setProfile(r.profile)
  }
  async function openConversation(id: string) {
    const r = await api<{ turns: Turn[] }>('conversations/' + encodeURIComponent(id))
    setTurns(r.turns)
    setInput('')
    setPane(null)
  }
  function show(target: Pane, id?: string) {
    void work(async () => {
      if (['profile', 'orders', 'browse', 'group'].includes(target)) await ensureSession()
      if (target === 'orders' || (target === 'cart' && profile)) await hydrate()
      setPane(target)
      setRestaurant(target === 'browse' ? id : undefined)
      setAttachedGroupId(target === 'group' ? id : undefined)
    })
  }
  function send(message: string, add_dish_id?: string, fresh = false) {
    void work(async () => {
      setPane(null)
      setInput('')
      setDraft({ text: '', message, name: '', traces: [] })
      try {
        await ensureSession()
        if (fresh) {
          setTurns([])
          await hydrate()
        }
        const next = await chat(
          {
            message,
            add_dish_id,
            conversation_id: fresh ? undefined : last?.conversation_id,
            turn_id: fresh ? undefined : last?.turn_id,
          },
          (event) => {
            setDraft((d) =>
              !d
                ? d
                : event.type === 'text'
                  ? { ...d, text: d.text + event.text }
                  : event.type === 'tool'
                    ? { ...d, name: event.name }
                    : event.type === 'trace'
                      ? { ...d, traces: [...d.traces, event.trace] }
                      : d,
            )
          },
        )
        setTurns((prev) => [...prev, next])
        if (next.cart) setCart(next.cart)
        if (read) speak(next.text)
        await hydrate()
      } catch (e) {
        if (profile) await hydrate().catch(() => undefined)
        throw e
      } finally {
        setDraft(undefined)
      }
    })
  }
  function mutate(item?: Item, n?: number) {
    void work(async () => {
      const result = item
        ? await tool(n ? 'update_cart_item' : 'remove_from_cart', {
            dish_id: item.dish_id,
            ...(n ? { quantity: n } : {}),
          })
        : await tool('clear_cart')
      setCart(result.cart ?? null)
      if (last?.preview) setNotice('Cart changed. Review a fresh preview before confirming.')
    })
  }
  function cancel(order: Order) {
    void work(async () => {
      const { order: updated } = await tool('cancel_order', { order_id: order.order_id })
      if (updated) setOrders((prev) => prev.map((o) => (o.order_id === updated.order_id ? updated : o)))
      await hydrate()
    })
  }
  const picks = {
    add: (dish: Dish) => send('Add ' + dish.name, dish.dish_id),
    busy,
    menu: (id: string) => show('browse', id),
  }
  function newChat() {
    if (busy) return
    setPane(null)
    setInput('')
    setTurns([])
    setError('')
    if (cart?.items.length) setNotice('New chat started. Your cart and its limits are still here.')
    document.querySelector('textarea')?.focus()
  }
  const side = (
    <nav aria-label="Workspace">
      <div className="brandline">
        <Brand />
        <button className="icon" aria-label="Collapse sidebar" onClick={() => setCollapsed(true)}>
          <PanelLeftClose size={19} />
        </button>
      </div>
      <button className="primary" disabled={busy} onClick={newChat}>
        <Plus size={19} />
        New chat
      </button>
      <button disabled={busy} onClick={() => show('browse')}>
        <Store />
        Browse restaurants
      </button>
      <button disabled={busy} onClick={() => show('orders')}>
        <ClipboardList />
        Your orders{activeOrder && <i className="live" />}
      </button>
      <button disabled={busy} onClick={() => show('group')}>
        <UsersRound />
        Group order
      </button>
      <div className="history">
        <h3>Recent chats</h3>
        {history.map((h) => (
          <button
            key={h.conversation_id}
            className={last?.conversation_id === h.conversation_id ? 'current' : ''}
            title={h.title}
            disabled={busy}
            onClick={() => work(() => openConversation(h.conversation_id))}
          >
            <MessageCircle size={16} />
            <span>{h.title}</span>
          </button>
        ))}
        {!history.length && <p>Your chats will appear here.</p>}
      </div>
      <button disabled={busy} onClick={() => show('connection')}>
        <Plug />
        Connect via MCP
      </button>
      <button disabled={busy} onClick={() => show('profile')}>
        <SlidersHorizontal />
        Preferences
      </button>
      <div className="identity">
        {account ? (
          <button disabled={busy} onClick={() => show('profile')}>
            <span className="avatar">{profile.display_name[0].toUpperCase()}</span>
            <span>{profile.display_name}</span>
            <ChevronRight />
          </button>
        ) : (
          <button disabled={busy} onClick={() => show('login')}>
            <CircleUserRound size={21} />
            Log in or sign up
            <LogIn size={17} />
          </button>
        )}
      </div>
    </nav>
  )
  const basket = (
    <Basket
      cart={cart}
      busy={busy}
      mutate={mutate}
      preview={() => send('preview order', undefined, Boolean(cart?.group_id))}
      groupOrder={() => show('group', cart?.group_id)}
      browse={() => show('browse')}
      profile={profile}
      edit={() => show('profile')}
    />
  )
  const warning = notice || error
  return (
    <div className={'app' + (collapsed ? ' collapsed' : '')}>
      <aside className="rail">{side}</aside>
      <main>
        <header className="topbar">
          <Brand />
          <button className="icon menu" onClick={() => show('nav')} aria-label="Open navigation">
            <Menu size={22} />
          </button>
          {collapsed && (
            <button
              className="icon expand"
              aria-label="Expand sidebar"
              onClick={() => setCollapsed(false)}
            >
              <PanelLeftOpen size={20} />
            </button>
          )}
          <button
            className="where"
            disabled={busy}
            onClick={() => show('profile')}
            aria-label="Edit delivery address"
          >
            <MapPin size={19} />
            <span>{profile?.address || 'Bengaluru'}</span>
            <ChevronDown size={16} />
          </button>
          <button
            className="icon audio"
            aria-label={read ? 'Mute Genie' : 'Read replies aloud'}
            title={read ? 'Mute Genie' : 'Read replies aloud'}
            onClick={() => {
              if (!('speechSynthesis' in window)) {
                setNotice('Read aloud is unavailable in this browser.')
                return
              }
              if (read) speak('')
              setRead(!read)
              setNotice(read ? 'Replies muted' : 'Genie will read new replies aloud.')
            }}
          >
            {read ? <Volume2 size={20} /> : <VolumeX size={20} />}
          </button>
          <button
            className="icon bag"
            disabled={busy}
            onClick={() => show('cart')}
            aria-label={'Open cart, ' + counter + ' items'}
          >
            <ShoppingBag size={21} />
            <span>{counter}</span>
          </button>
        </header>
        {activeOrder && (
          <button className="active-order" disabled={busy} onClick={() => show('orders')}>
            <i className="live" />
            {activeOrder.restaurant.name} · {statuses[activeOrder.status]}
            <ChevronRight size={15} />
          </button>
        )}
        {profile && streamDown && (
          <small className="note">Reconnecting to live tracking. Open orders for a fresh update.</small>
        )}
        <div className="viewport">
          <div className={'thread ' + (!turns.length && !draft ? 'intro' : '')} ref={thread}>
            {!turns.length && !draft ? (
              <Welcome busy={busy} send={send} />
            ) : (
              turns.map((t) => (
                <article className="turn" key={t.turn_id}>
                  <p className="message">{t.message}</p>
                  <div className="assistant">
                    <strong className="row">
                      <Sparkles size={16} />
                      Genie
                      <PlayReply speak={speak} text={t.text} playing={speaking === t.text} />
                    </strong>
                    <p className="answer">{t.text}</p>
                    {t.weather && (
                      <small className="subtle">
                        Weather for {t.weather.city} at{' '}
                        {new Date(t.weather.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}{' '}
                        IST ·{' '}
                        <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
                          Open-Meteo
                        </a>{' '}
                        ·{' '}
                        <a
                          href="https://creativecommons.org/licenses/by/4.0/"
                          target="_blank"
                          rel="noreferrer"
                        >
                          CC BY 4.0
                        </a>
                      </small>
                    )}
                    {!!t.dishes?.length && <Dishes dishes={t.dishes} {...picks} />}
                    {t.preview && (
                      <Checkout
                        preview={t.preview}
                        current={
                          last === t &&
                          !draft &&
                          cart?.version === t.preview.cart.version &&
                          t.preview.address === profile?.address
                        }
                        busy={busy}
                        send={send}
                      />
                    )}
                    {t.order && (
                      <Tracking
                        order={orders.find((o) => o.order_id === t.order?.order_id) ?? t.order}
                        busy={busy}
                        cancel={cancel}
                      />
                    )}
                    <TraceList traces={t.traces} />
                  </div>
                </article>
              ))
            )}
            {draft && (
              <article className="turn">
                <p className="message">{draft.message}</p>
                <LoadingReply {...draft} />
              </article>
            )}
          </div>
          <Composer send={send} busy={busy} value={input} setValue={setInput} notice={setNotice} />
        </div>
      </main>
      <aside className="basket">{basket}</aside>
      {warning && !pane && (
        <div role={error ? 'alert' : 'status'} className="toast">
          {warning}
          {error && (
            <button className="icon" aria-label="Refresh" onClick={() => work(init)}>
              <RefreshCcw size={18} />
            </button>
          )}
          <button
            className="icon"
            aria-label="Dismiss"
            onClick={() => {
              setNotice('')
              setError('')
            }}
          >
            <X size={18} />
          </button>
        </div>
      )}
      {pane && (
        <Dialog
          key={pane}
          pane={pane}
          close={() => {
            if (pane === 'group') setInvitation(undefined)
            if (pane === 'profile' && invitation) {
              setPane('group')
              return
            }
            setPane(null)
            setNotice('')
          }}
          notice={warning}
        >
          {pane === 'nav' ? (
            side
          ) : pane === 'cart' ? (
            basket
          ) : pane === 'browse' ? (
            <Browse initialId={restaurant} picks={picks} />
          ) : pane === 'group' ? (
            profile && (
              <GroupOrder
                profile={profile}
                joining={invitation}
                attachedId={attachedGroupId}
                clearInvite={() => setInvitation(undefined)}
                preferences={() => show('profile')}
                preview={() => send('preview order', undefined, true)}
                refreshCart={() => work(() => hydrate())}
              />
            )
          ) : pane === 'connection' ? (
            <Connection user={account} login={() => show('login')} />
          ) : pane === 'orders' ? (
            <div className="stack">
              {!orders.length && <p>No orders yet. Confirm your first cart to track it here.</p>}
              {orders.map((o) => (
                <Tracking key={o.order_id} order={o} busy={busy} cancel={cancel} />
              ))}
            </div>
          ) : (
            <Account
              view={pane}
              profile={profile}
              switchView={show}
              logout={() =>
                work(async () => {
                  await api('auth/logout', {})
                  clearAccount()
                })
              }
              saved={(p, reset) =>
                work(async () => {
                  if (reset) clearAccount()
                  setProfile(p)
                  setPane(invitation ? 'group' : null)
                  if (!reset) {
                    setTurns([])
                    setInput('')
                    setNotice('Preferences updated. A new chat uses your latest settings.')
                  }
                  await hydrate(reset)
                })
              }
            />
          )}
        </Dialog>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
