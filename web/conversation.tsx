import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  AudioLines,
  Clock3,
  CodeXml,
  Mic,
  MicOff,
  Sparkles,
  Square,
  Volume2,
} from 'lucide-react'
import type { Trace } from '../shared/types'
import { CuisinePhoto, Genie } from './art'

const recommendations = [
  ['Something spicy', 'Under ₹300', 0, 'Something spicy under ₹300'],
  ['South Indian', 'In 30 minutes', 1, 'South Indian food in 30 minutes'],
  ['A sweet treat', 'Under ₹150', 2, 'A dessert under ₹150'],
] as const

export function Welcome({ send, busy }: { send: (value: string) => void; busy: boolean }) {
  return (
    <section className="welcome">
      <Genie />
      <h1>What are you craving?</h1>
      <p>Tell Genie what you like, your budget, or how soon you want it.</p>
      <div className="suggestions">
        {recommendations.map(([title, subtitle, index, message]) => (
          <button key={index} disabled={busy} onClick={() => send(message)}>
            <span className="photowrap">
              <CuisinePhoto index={index} />
            </span>
            <span className="caption">
              <strong>{title}</strong>
              <small>{subtitle}</small>
              <ArrowUpRight size={17} />
            </span>
          </button>
        ))}
      </div>
      <button className="now" disabled={busy} onClick={() => send('Find a meal for me right now')}>
        <Clock3 size={16} />
        What’s good right now?
      </button>
    </section>
  )
}

type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  start(): void
  stop(): void
  abort(): void
  onerror: (e: { error: string }) => void
  onresult: (e: { results: { isFinal: boolean; [i: number]: { transcript: string } }[] }) => void
  onend: () => void
}

function voiceApi() {
  const w = window as Window & {
    SpeechRecognition?: new () => Recognition
    webkitSpeechRecognition?: new () => Recognition
  }
  return w.SpeechRecognition || w.webkitSpeechRecognition
}
export function Composer({
  value,
  setValue,
  send,
  busy,
  notice,
}: {
  value: string
  setValue: (s: string) => void
  send: (s: string) => void
  busy: boolean
  notice: (s: string) => void
}) {
  const recognition = useRef<Recognition | null>(null)
  const [listening, setListening] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const Engine = voiceApi()
  useEffect(
    () => () => {
      recognition.current?.abort()
    },
    [],
  )
  useEffect(() => {
    const el = input.current!
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [value])
  function dictate() {
    if (listening) {
      recognition.current?.stop()
      return
    }
    if (!Engine) {
      notice('Voice input is unavailable here. Type your request instead.')
      return
    }
    const rec = new Engine()
    rec.lang = 'en-IN'
    rec.continuous = false
    rec.interimResults = false
    rec.onerror = (e) =>
      notice(
        e.error === 'not-allowed'
          ? 'Microphone access blocked. Allow it in your browser or type instead.'
          : 'Could not hear that. Try again or type your request.',
      )
    rec.onresult = (e) => {
      const text = Array.from(e.results)
        .filter((r) => r.isFinal)
        .map((r) => r[0].transcript)
        .join(' ')
      if (text) {
        setValue((value + ' ' + text).trim().slice(0, 1000))
        input.current?.focus()
      }
    }
    rec.onend = () => {
      setListening(false)
      recognition.current = null
    }
    try {
      recognition.current = rec
      rec.start()
      setListening(true)
    } catch {
      notice('Microphone unavailable. Type your request instead.')
    }
  }
  return (
    <div className="composer">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy && !listening && value.trim()) send(value.trim())
        }}
      >
        <Sparkles size={21} className="sparkle" />
        <textarea
          rows={1}
          maxLength={1000}
          aria-label="Message Genie"
          ref={input}
          value={value}
          readOnly={listening}
          placeholder={listening ? 'Listening…' : 'Ask Genie for a meal…'}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              e.currentTarget.form?.requestSubmit()
            }
          }}
        />
        <button
          type="button"
          disabled={busy && !listening}
          className={'icon ' + (listening ? 'listening' : '')}
          aria-label={listening ? 'Stop listening' : 'Voice input'}
          title={Engine ? 'Dictate a message' : 'Voice input unavailable'}
          onClick={dictate}
        >
          {listening ? (
            <Square size={17} fill="currentColor" />
          ) : Engine ? (
            <Mic size={21} />
          ) : (
            <MicOff size={21} />
          )}
        </button>
        <button
          aria-label="Send message"
          disabled={busy || listening || !value.trim()}
          className="send icon"
        >
          <ArrowUp size={22} strokeWidth={2.5} />
        </button>
      </form>
      <p className="footnote">
        {listening
          ? 'Tap stop, check your words, then send.'
          : 'Genie always asks before placing an order.'}
      </p>
    </div>
  )
}

export function TraceList({ traces }: { traces: Trace[] }) {
  return traces.length ? (
    <details className="trace">
      <summary>
        <CodeXml size={15} /> {traces.length} tool {traces.length === 1 ? 'call' : 'calls'} ·{' '}
        {Math.round(traces.reduce((n, t) => n + t.duration_ms, 0))} ms
      </summary>
      {traces.map((t, i) => (
        <details key={i}>
          <summary>
            {t.name} · {t.ok ? 'OK' : (t.code ?? 'Failed')} · {Math.round(t.duration_ms)} ms
          </summary>
          <pre>{JSON.stringify({ input: t.input, output: t.output }, null, 2)}</pre>
        </details>
      ))}
    </details>
  ) : null
}
const progress: Record<string, string> = {
  search_restaurants: 'Comparing dishes nearby',
  get_menu: 'Checking the menu',
  add_to_cart: 'Adding to your cart',
  view_cart: 'Checking your cart',
  revise_cart_budget: 'Checking the new cart limit',
  preview_order: 'Checking your order',
  place_order: 'Submitting your confirmation',
  track_order: 'Checking delivery progress',
  cancel_order: 'Cancelling your order',
  get_order_history: 'Looking up recent orders',
  get_profile: 'Checking your preferences',
}
export function LoadingReply({ text, name, traces }: { text: string; name: string; traces: Trace[] }) {
  return (
    <div className="assistant">
      <strong className="row">
        <Sparkles size={16} />
        Genie
      </strong>
      <p className="answer" role="status">
        {text || (
          <span className="row loading">
            <AudioLines size={17} />
            {progress[name] ?? 'Working on that…'}
          </span>
        )}
      </p>
      <TraceList traces={traces} />
    </div>
  )
}
export function PlayReply({
  speak,
  text,
  playing,
}: {
  speak: (text: string) => void
  text: string
  playing: boolean
}) {
  return (
    <button
      className="icon"
      aria-label={playing ? 'Stop reading' : 'Read aloud'}
      onClick={() => speak(playing ? '' : text)}
    >
      {playing ? <Square size={15} /> : <Volume2 size={16} />}
    </button>
  )
}
