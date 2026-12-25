import express, { type Express, type ErrorRequestHandler } from 'express'
import { randomUUID } from 'node:crypto'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { env, log, production } from './config.ts'
import { Fault, reject } from './domain.ts'
import { pool } from './db.ts'
import { authRoutes } from './auth.ts'
export function baseApp() {
  const app = express()
  app.set('trust proxy', env.TRUST_PROXY_HOPS)
  app.disable('x-powered-by')
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { 'upgrade-insecure-requests': production ? [] : null } },
    }),
  )
  const origins = new Set([new URL(env.PUBLIC_URL).origin])
  if (!production)
    for (const port of [env.PORT, 5173])
      for (const host of ['127.0.0.1', 'localhost']) origins.add('http://' + host + ':' + port)
  app.use((req, res, next) => {
    const id = randomUUID()
    res.locals.requestId = id
    res.set('X-Request-Id', id)
    if (req.path.startsWith('/api/') || req.path === '/mcp') res.set('Cache-Control', 'no-store')
    const start = performance.now()
    res.on('finish', () =>
      log.info(
        {
          id,
          method: req.method,
          route: req.route?.path,
          status: res.statusCode,
          duration_ms: Math.round(performance.now() - start),
        },
        'request',
      ),
    )
    const origin = req.get('origin')
    if (origin && !origins.has(origin)) reject('FORBIDDEN', 'Origin denied.', 403)
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      if (
        req.get('sec-fetch-site') === 'cross-site' ||
        (req.headers.cookie && !origin && !req.get('authorization'))
      )
        reject('FORBIDDEN', 'Missing trusted origin.', 403)
      if (req.method !== 'DELETE' && !req.is('application/json'))
        reject('INVALID_INPUT', 'Send application/json.', 415)
    }
    next()
  })
  const limit = (n: number) =>
    rateLimit({
      windowMs: 60000,
      limit: n,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: {
        ok: false,
        code: 'RATE_LIMITED',
        message: 'Too many requests. Try again in one minute.',
      },
    })
  app.use('/api/auth/login', limit(20))
  app.use('/api/auth/signup', limit(15))
  app.use(['/api/auth/guest', '/api/eval/token'], limit(240))
  app.use('/api', limit(2000))
  app.use('/mcp', limit(4000))
  app.use(express.json({ limit: '48kb' }))
  app.get('/health', (_req, res) => {
    res.json({ ok: true })
  })
  app.get('/ready', async (_req, res) => {
    const row = (
      await pool.query(
        'select (select count(*) from dishes)=3000 and (select count(*) from restaurants)=120 as ready',
      )
    ).rows[0]
    res.status(row.ready ? 200 : 503).json({ ok: row.ready })
  })
  authRoutes(app)
  return app
}
export function safeFault(err: unknown) {
  if (err instanceof Fault) return err
  if (err instanceof z.ZodError)
    return new Fault(
      'INVALID_INPUT',
      'Check ' + (err.issues[0]?.path.join('.') || 'request fields') + '.',
      400,
    )
  if (err instanceof SyntaxError && 'body' in err)
    return new Fault('INVALID_INPUT', 'Malformed JSON.', 400)
  if (err instanceof Error && 'status' in err && err.status === 413)
    return new Fault('INVALID_INPUT', 'Request too large.', 413)
  return new Fault(
    'INTERNAL_ERROR',
    'Unable to complete this request. Check current state before retrying.',
    500,
  )
}
export function errors(app: Express) {
  app.use((_req, _res) => reject('NOT_FOUND', 'Route not found.', 404))
  const handle: ErrorRequestHandler = (err, _req, res, _next) => {
    const fault = safeFault(err)
    if (fault.status >= 500)
      log.error(
        { id: res.locals.requestId, code: fault.code, type: err?.name, dbCode: err?.code },
        'request failed',
      )
    if (fault.status === 401) res.set('WWW-Authenticate', 'Bearer realm="Twiggy"')
    if (res.headersSent) {
      res.end()
      return
    }
    res.status(fault.status).json({ ok: false, code: fault.code, message: fault.message })
  }
  app.use(handle)
}
