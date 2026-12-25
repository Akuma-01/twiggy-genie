import { scrypt, timingSafeEqual } from 'node:crypto'
import { parseCookie } from 'cookie'
import type { Express, Request, Response } from 'express'
import { z } from 'zod'
import { pool, tx, type Db } from './db.ts'
import { env } from './config.ts'
import { allergens, city, diet, hash, money, normalize, paise, reject, secret } from './domain.ts'
import type { Profile } from '../shared/types.ts'

const preferences = z
  .strictObject({
    display_name: z.string().trim().min(1).max(60),
    city,
    address: z.string().trim().min(1).max(300),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    diet,
    allergens,
    budget: money.nullable(),
  })
  .partial()
const credentials = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  password: z.string().min(10).max(128),
})
const sessionName = env.PUBLIC_URL.startsWith('https:') ? '__Host-twiggy' : 'twiggy'
const cookieOptions = {
  httpOnly: true,
  sameSite: 'strict' as const,
  path: '/',
  secure: sessionName.startsWith('__Host'),
}
const passwordKey = (password: string, salt: string) =>
  new Promise<Buffer>((resolve, rejectKey) =>
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (err, key) =>
      err ? rejectKey(err) : resolve(key),
    ),
  )
export async function issue(db: Db, user: string, kind: 'session' | 'agent' | 'eval' | 'mcp') {
  const token = secret()
  const seconds = { session: 604800, mcp: 2592000, agent: 120, eval: 86400 }[kind]
  const expires_at = new Date(Date.now() + seconds * 1000).toISOString()
  await db.query('insert into tokens(digest,user_id,kind,expires_at) values($1,$2,$3,$4)', [
    hash(token),
    user,
    kind,
    expires_at,
  ])
  return { token, expires_at }
}
export async function authenticate(req: Request, mcp = false) {
  const bearer = req.get('authorization')?.match(/^Bearer ([\w-]{43})$/i)?.[1]
  const key =
    bearer ??
    (!mcp && !req.get('authorization') ? parseCookie(req.headers.cookie ?? '')[sessionName] : undefined)
  if (!key) reject('UNAUTHORIZED', 'Sign in or provide a valid token.', 401)
  const kinds = mcp ? ['mcp', 'eval', 'agent'] : bearer ? ['eval'] : ['session']
  const identity = (
    await pool.query(
      'select user_id,kind from tokens where digest=$1 and kind=any($2) and expires_at>now()',
      [hash(key), kinds],
    )
  ).rows[0]
  if (!identity) reject('UNAUTHORIZED', 'Sign in or provide a valid token.', 401)
  return { user: String(identity.user_id), kind: String(identity.kind), key }
}
export async function profile(
  db: Db,
  user: string,
  lock = false,
): Promise<Profile & { version: number }> {
  const row = (
    await db.query(
      'select p.*,u.account_type from profiles p join users u on u.id=p.user_id where p.user_id=$1' +
        (lock ? ' for update of p' : ''),
      [user],
    )
  ).rows[0]
  if (!row) reject('UNAUTHORIZED', 'Profile unavailable.', 401)
  const { display_name, city, address, lat, lng, diet, allergens, budget_paise, version, account_type } =
    row
  return {
    display_name,
    city,
    address,
    lat,
    lng,
    diet,
    allergens,
    budget: budget_paise === null ? null : budget_paise / 100,
    account_type,
    version,
  }
}
async function saveProfile(
  db: Db,
  user: string,
  input: z.infer<typeof preferences>,
  original?: Profile,
) {
  const values = {
    display_name: 'Guest',
    city: 'Bengaluru',
    diet: 'veg',
    allergens: [],
    ...original,
    ...input,
  }
  if ((input.lat === undefined) !== (input.lng === undefined))
    reject('INVALID_LOCATION', 'Provide both latitude and longitude.', 400)
  const center = (
    await db.query('select avg(lat) as lat, avg(lng) as lng from restaurants where city=$1', [
      values.city,
    ])
  ).rows[0]
  if (center.lat === null) reject('NOT_READY', 'Catalogue unavailable.', 503)
  const reset =
    original?.city !== values.city ||
    (input.address !== undefined && original?.address !== input.address)
  const location = input.lat !== undefined ? input : reset ? center : original!
  const address =
    input.address ?? (original?.city === values.city ? original.address : values.city + ' city centre')
  await db.query(
    `insert into profiles(user_id,display_name,city,address,lat,lng,diet,allergens,budget_paise)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict(user_id) do update set
 display_name=$2,city=$3,address=$4,lat=$5,lng=$6,diet=$7,allergens=$8,budget_paise=$9,version=profiles.version+1`,
    [
      user,
      values.display_name,
      values.city,
      address,
      location.lat,
      location.lng,
      values.diet,
      normalize(values.allergens),
      values.budget ? paise(values.budget) : null,
    ],
  )
  return profile(db, user)
}
async function create(
  kind: Profile['account_type'],
  input: z.infer<typeof preferences>,
  email?: string,
  password?: string,
) {
  const salt = secret()
  const passwordHash = password ? salt + '.' + (await passwordKey(password, salt)).toString('hex') : null
  return tx(async (db) => {
    const user = (
      await db.query(
        'insert into users(account_type,email,password_hash) values($1,$2,$3) on conflict(email) do nothing returning id',
        [kind, email, passwordHash],
      )
    ).rows[0]?.id
    if (!user) reject('EMAIL_REGISTERED', 'Sign in with this email or use another one.')
    const p = await saveProfile(db, user, input)
    await db.query('insert into carts(user_id) values($1)', [user])
    return { profile: p, ...(await issue(db, user, kind === 'eval' ? 'eval' : 'session')) }
  })
}
function session(res: Response, result: { token: string; profile: Profile; expires_at: string }) {
  res
    .cookie(sessionName, result.token, { ...cookieOptions, expires: new Date(result.expires_at) })
    .json({ profile: result.profile })
}
export function authRoutes(app: Express) {
  app.post('/api/eval/token', async (req, res) => {
    const input = z
      .strictObject({ diet, city, allergens: allergens.default([]), budget: money.optional() })
      .parse(req.body)
    const { token } = await create('eval', { ...input, display_name: 'Evaluator' })
    res.json({ token })
  })
  app.post('/api/auth/guest', async (req, res) =>
    session(res, await create('guest', z.strictObject({ city: city.optional() }).parse(req.body))),
  )
  app.post('/api/auth/signup', async (req, res) => {
    const { email, password, ...input } = preferences.extend(credentials.shape).parse(req.body)
    session(res, await create('user', { display_name: 'Food lover', ...input }, email, password))
  })
  app.post('/api/auth/login', async (req, res) => {
    const { email, password } = credentials.parse(req.body)
    const account = (
      await pool.query("select id,password_hash from users where email=$1 and account_type='user'", [
        email,
      ])
    ).rows[0]
    const [salt, digest] = account?.password_hash.split('.') ?? [secret(), '00'.repeat(64)]
    const key = await passwordKey(password, salt)
    if (!timingSafeEqual(key, Buffer.from(digest, 'hex')) || !account)
      reject('UNAUTHORIZED', 'Incorrect email or password.', 401)
    session(
      res,
      await tx(async (db) => ({
        profile: await profile(db, account.id),
        ...(await issue(db, account.id, 'session')),
      })),
    )
  })
  app.post('/api/auth/logout', async (req, res) => {
    const token = parseCookie(req.headers.cookie ?? '')[sessionName]
    if (token) await pool.query("delete from tokens where digest=$1 and kind='session'", [hash(token)])
    res.clearCookie(sessionName, cookieOptions).json({ ok: true })
  })
  app.get('/api/profile', async (req, res) => {
    if (!req.get('authorization') && !parseCookie(req.headers.cookie ?? '')[sessionName]) {
      res.json({ profile: null })
      return
    }
    const { user } = await authenticate(req)
    res.json({ profile: await tx((db) => profile(db, user)) })
  })
  app.patch('/api/profile', async (req, res) => {
    const { user } = await authenticate(req)
    const input = preferences.parse(req.body)
    res.json({
      profile: await tx(async (db) => saveProfile(db, user, input, await profile(db, user, true))),
    })
  })
  app.post('/api/mcp/token', async (req, res) => {
    const { user, kind } = await authenticate(req)
    if (kind !== 'session') reject('FORBIDDEN', 'Browser sign-in required.', 403)
    res.json(await tx((db) => issue(db, user, 'mcp')))
  })
  app.delete('/api/mcp/token', async (req, res) => {
    const { user } = await authenticate(req)
    await pool.query("delete from tokens where user_id=$1 and kind='mcp'", [user])
    res.json({ ok: true })
  })
}
