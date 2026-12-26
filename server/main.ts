import express from 'express'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { env, log } from './config.ts'
import { baseApp, errors } from './http.ts'
import { commerceRoutes } from './mcp.ts'
import { groupRoutes } from './groups.ts'
import { chatRoutes } from './chat.ts'
import { live } from './events.ts'
import { pool } from './db.ts'

export async function start(port = env.PORT) {
  const app = baseApp()
  let url = ''
  commerceRoutes(app)
  groupRoutes(app)
  chatRoutes(app, () => url)
  const stop = await live(app)
  app.use(express.static(resolve('dist/web')))
  errors(app)
  const server = createServer(app)
  server.listen(port, port === 0 ? '127.0.0.1' : '0.0.0.0')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Server failed to listen')
  url = 'http://127.0.0.1:' + address.port
  log.info({ port: address.port }, 'Twiggy ready')
  return {
    url,
    close: async () => {
      const closed = once(server, 'close')
      server.close()
      await stop()
      server.closeIdleConnections()
      await closed
    },
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const service = await start()
  const shutdown = async () => {
    await service.close()
    await pool.end()
  }
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
}
