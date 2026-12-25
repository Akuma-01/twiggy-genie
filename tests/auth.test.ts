import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, test, expect } from 'vitest'
import { baseApp, errors } from '../server/http.ts'
import { env } from '../server/config.ts'
const app = baseApp()
errors(app)
const server = app.listen(0, '127.0.0.1')
let url = ''
beforeAll(async () => {
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw Error()
  url = 'http://127.0.0.1:' + address.port + '/api/'
})
afterAll(() => {
  server.close()
})
const credentials = { email: randomUUID() + '@example.org', password: randomUUID() }
const request = (
  path: string,
  body?: object,
  cookie = '',
  origin = env.PUBLIC_URL,
  method = body ? 'POST' : 'GET',
) =>
  fetch(url + path, {
    method,
    headers: { cookie, origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
const login = async () =>
  (await request('auth/login', credentials)).headers.get('set-cookie')!.split(';')[0]
test('register with secure browser session', async () => {
  const r = await request('auth/signup', {
    ...credentials,
    email: ' ' + credentials.email.toUpperCase() + ' ',
    city: 'Pune',
  })
  expect(r.headers.get('set-cookie')).toMatch(/HttpOnly.*SameSite=Strict/)
  expect((await r.json()).profile.city).toBe('Pune')
})
test('duplicate email rejected', async () =>
  expect((await request('auth/signup', credentials)).status).toBe(409))
test('invalid password rejected', async () =>
  expect((await request('auth/login', { ...credentials, password: randomUUID() })).status).toBe(401))
test('profile and address persist across sessions', async () => {
  const r = await request(
    'profile',
    { address: 'Road 1', diet: 'jain', allergens: ['Peanuts'], budget: 499.99 },
    await login(),
    env.PUBLIC_URL,
    'PATCH',
  )
  expect(r.ok).toBe(true)
  const p = (await (await request('profile', undefined, await login())).json()).profile
  expect(p).toMatchObject({ address: 'Road 1', diet: 'jain', allergens: ['peanut'], budget: 499.99 })
})
test('logout revokes existing session', async () => {
  const cookie = await login()
  await request('auth/logout', {}, cookie)
  expect((await request('profile', undefined, cookie)).status).toBe(401)
})
test('untrusted origin rejected', async () =>
  expect((await request('auth/logout', {}, await login(), 'https://host.invalid')).status).toBe(403))
test('fresh evaluation users', async () => {
  const input = { diet: 'veg', city: 'Bengaluru', allergens: ['peanuts'], budget: 500 }
  const get = async () => (await (await request('eval/token', input)).json()).token
  const token = await get()
  expect(token).toHaveLength(43)
  expect(await get()).not.toBe(token)
  const r = await fetch(url + 'profile', { headers: { authorization: 'Bearer ' + token } })
  expect((await r.json()).profile).toMatchObject({
    diet: 'veg',
    city: 'Bengaluru',
    allergens: ['peanut'],
    budget: 500,
    account_type: 'eval',
  })
})
test('no role injection', async () =>
  expect(
    (await request('eval/token', { diet: 'veg', city: 'Bengaluru', account_type: 'user' })).status,
  ).toBe(400))
