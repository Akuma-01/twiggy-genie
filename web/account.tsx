import { useState } from 'react'
import { Check, Copy, KeyRound, LogOut } from 'lucide-react'
import type { Profile } from '../shared/types'
import { api, diets, explain, time } from './api'

type AccountView = 'login' | 'signup' | 'profile'
type AccountProps = {
  view: AccountView
  profile: Profile | null
  switchView: (view: AccountView) => void
  saved: (profile: Profile, reset: boolean) => void
  logout: () => void
}
const cities = ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune']
const allergens = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut']

export function Account({ view, profile, switchView, saved, logout }: AccountProps) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const editing = view === 'profile',
    login = view === 'login'
  const current = editing ? profile : null
  const [city, setCity] = useState(current?.city ?? cities[0])
  const guest = profile && profile.account_type === 'guest'
  const choices = Array.from(new Set([...allergens, ...(current?.allergens ?? [])]))
  return (
    <form
      className="stack account"
      onSubmit={async (e) => {
        e.preventDefault()
        const f = new FormData(e.currentTarget)
        const value = (name: string) => String(f.get(name) ?? '').trim()
        const credentials = editing ? {} : { email: value('email'), password: f.get('password') }
        const address = value('address')
        const lat = value('lat'),
          lng = value('lng')
        if (Boolean(lat) !== Boolean(lng)) {
          setError('Enter both coordinates or leave them both blank.')
          return
        }
        setBusy(true)
        try {
          const res = await api<{ profile: Profile }>(
            editing ? 'profile' : 'auth/' + view,
            {
              ...credentials,
              ...(login
                ? {}
                : {
                    city,
                    display_name: value('display_name'),
                    diet: value('diet'),
                    ...(address ? { address } : {}),
                    ...(lat ? { lat: Number(lat), lng: Number(lng) } : {}),
                    allergens: f.getAll('allergens'),
                    ...(value('budget')
                      ? { budget: Number(value('budget')) }
                      : editing
                        ? { budget: null }
                        : {}),
                  }),
            },
            editing ? 'PATCH' : 'POST',
          )
          saved(res.profile, !editing)
        } catch (e) {
          setError(explain(e))
        } finally {
          setBusy(false)
        }
      }}
    >
      {guest && (
        <p className="note">
          {editing
            ? 'Guest preferences last for this session.'
            : 'Signing in opens a separate account. Guest orders, chats and preferences stay with the guest session.'}
        </p>
      )}
      {!editing && (
        <>
          <label>
            Email address
            <input name="email" type="email" autoComplete="email" required maxLength={254} />
          </label>
          <label>
            Password
            <input
              name="password"
              type="password"
              placeholder={login ? 'Enter your password' : 'At least 10 characters'}
              autoComplete={login ? 'current-password' : 'new-password'}
              minLength={10}
              maxLength={128}
              required
            />
          </label>
        </>
      )}
      {!login && (
        <>
          <label>
            Your name
            <input
              name="display_name"
              autoComplete="given-name"
              maxLength={60}
              required
              defaultValue={current?.display_name}
            />
          </label>
          <div className="pair">
            <label>
              Delivery city
              <select name="city" value={city} onChange={(e) => setCity(e.target.value)}>
                {cities.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              Diet
              <select name="diet" defaultValue={current?.diet ?? 'veg'}>
                {Object.entries(diets).map(([v, label]) => (
                  <option value={v} key={v}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            Delivery address
            <input
              key={city}
              name="address"
              maxLength={200}
              required={editing}
              autoComplete="street-address"
              placeholder={editing ? 'Street and neighbourhood' : 'Optional · defaults to city centre'}
              defaultValue={city === current?.city ? current.address : ''}
            />
          </label>
          {editing && (
            <details>
              <summary>Delivery coordinates</summary>
              <p className="subtle">
                Delivery times use the city centre unless you set both coordinates. Update them when you
                change your address.
              </p>
              <div className="pair" key={city}>
                <label>
                  Latitude
                  <input
                    type="number"
                    step="any"
                    min="-90"
                    max="90"
                    name="lat"
                    defaultValue={city === current?.city ? current.lat : ''}
                  />
                </label>
                <label>
                  Longitude
                  <input
                    type="number"
                    step="any"
                    min="-180"
                    max="180"
                    name="lng"
                    defaultValue={city === current?.city ? current.lng : ''}
                  />
                </label>
              </div>
            </details>
          )}
          <fieldset>
            <legend>Allergens to avoid</legend>
            <div className="options">
              {choices.map((a) => (
                <label key={a}>
                  <input
                    type="checkbox"
                    name="allergens"
                    value={a}
                    defaultChecked={current?.allergens.includes(a)}
                  />
                  {a === 'tree_nut' ? 'Tree nuts' : a === 'peanut' ? 'Peanuts' : a}
                </label>
              ))}
            </div>
          </fieldset>
          <label>
            Order budget (₹)
            <input
              name="budget"
              type="number"
              step="0.01"
              min="0.01"
              defaultValue={current?.budget ?? ''}
              placeholder="Optional"
            />
          </label>
        </>
      )}
      {error && (
        <p role="alert" className="note">
          {error}
        </p>
      )}
      <button className="primary" disabled={busy}>
        {busy ? 'Please wait…' : editing ? 'Save preferences' : login ? 'Log in' : 'Create account'}
      </button>
      {!editing && (
        <button
          type="button"
          className="link"
          disabled={busy}
          onClick={() => switchView(login ? 'signup' : 'login')}
        >
          {login ? 'New to Twiggy? Create an account' : 'Already registered? Log in'}
        </button>
      )}
      {editing && (
        <button type="button" disabled={busy} className="quiet" onClick={logout}>
          <LogOut size={17} />
          {guest ? 'End guest session' : 'Log out'}
        </button>
      )}
    </form>
  )
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState('')
  return (
    <label>
      {label}
      <span className="row copy">
        <input readOnly value={value} onFocus={(e) => e.target.select()} />
        <button
          type="button"
          aria-label={'Copy ' + label}
          className="icon"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value)
              setCopied('Copied')
            } catch {
              setCopied('Select the field and copy manually.')
            }
          }}
        >
          {copied === 'Copied' ? <Check /> : <Copy />}
        </button>
      </span>
      <span aria-live="polite" className="subtle">
        {copied}
      </span>
    </label>
  )
}

export function Connection({ user, login }: { user: boolean; login: () => void }) {
  const [credential, setCredential] = useState<{ token: string; expires_at: string }>()
  const [status, setStatus] = useState(''),
    [busy, setBusy] = useState(false)
  async function issue(revoke = false) {
    setBusy(true)
    setStatus('')
    try {
      if (revoke) {
        await api('mcp/token', {}, 'DELETE')
        setCredential(undefined)
        setStatus('Tokens revoked.')
      } else setCredential(await api('mcp/token', {}))
    } catch (e) {
      setStatus(explain(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="stack">
      <p>
        Connect an MCP assistant over Streamable HTTP. Set the URL below and use a bearer token in the
        Authorization header.
      </p>
      <CopyField label="Server URL" value={location.origin + '/mcp'} />
      {user ? (
        <>
          <p className="note">
            Anyone with your token can read your address and place orders on your account. Only share it
            with an assistant you trust.
          </p>
          {!credential ? (
            <button className="primary" disabled={busy} onClick={() => issue()}>
              <KeyRound size={18} />
              Create token
            </button>
          ) : (
            <>
              <CopyField label="Bearer token" value={credential.token} />
              <p className="subtle">Shown once · expires {time(credential.expires_at, true)} IST</p>
            </>
          )}
          <button
            className="quiet"
            disabled={busy}
            onClick={() => {
              if (confirm('Revoke access for all connected assistants?')) void issue(true)
            }}
          >
            Revoke all MCP tokens
          </button>
          <p aria-live="polite">{status}</p>
        </>
      ) : (
        <button className="primary" onClick={login}>
          Log in to connect
        </button>
      )}
    </div>
  )
}
