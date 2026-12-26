import type { Result, Trace, Turn } from '../shared/types'

export class RequestError extends Error {
  constructor(
    message: string,
    public code?: string,
  ) {
    super(message)
  }
}

async function getResponse(
  path: string,
  body?: object,
  method = body ? 'POST' : 'GET',
  accept = 'application/json',
) {
  const response = await fetch('/api/' + path, {
    headers: { 'Content-Type': 'application/json', Accept: accept },
    method,
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(65000),
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new RequestError(error.message || 'Could not reach Twiggy. Please try again.', error.code)
  }
  return response
}

export async function api<T = Result>(path: string, body?: object, method?: string): Promise<T> {
  const response = await getResponse(path, body, method)
  if (response.status === 204) return {} as T
  const data = await response.json()
  if (data.ok === false) throw new RequestError(data.message || 'That request failed.', data.code)
  return data
}

export const tool = (name: string, body: object = {}) => api('tools/' + name, body)
type Event =
  | { type: 'tool'; name: string }
  | { type: 'trace'; trace: Trace }
  | { type: 'text'; text: string }
  | { type: 'done'; turn: Turn }
  | { type: 'error'; message: string; code?: string }
export async function chat(body: object, onEvent: (e: Event) => void) {
  const stream = await getResponse('chat', body, 'POST', 'application/x-ndjson')
  const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  while (true) {
    const { value, done } = await reader.read()
    buffer += value ?? '\n'
    const lines = buffer.split('\n')
    buffer = lines.pop()!
    for (const line of lines) {
      if (!line.trim()) continue
      const event = JSON.parse(line) as Event
      if (event.type === 'error') throw new RequestError(event.message, event.code)
      if (event.type === 'done') return event.turn
      onEvent(event)
    }
    if (done)
      throw new RequestError('The reply was interrupted. Check your cart and orders before retrying.')
  }
}

export const money = (value: number) => '₹' + value.toLocaleString('en-IN', { maximumFractionDigits: 2 })
export const time = (at: string, date = false) =>
  new Date(at).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    ...(date ? { day: 'numeric', month: 'short' } : {}),
  })
export const diets = {
  veg: 'Vegetarian',
  jain: 'Jain',
  eggetarian: 'Eggetarian',
  nonveg: 'Non-vegetarian',
}
export const list = (values: string[]) => values.map((x) => x.replaceAll('_', ' ')).join(', ')
export const explain = (e: unknown) =>
  e instanceof RequestError
    ? e.message
    : 'Connection issue. Refresh to check what changed before retrying.'
