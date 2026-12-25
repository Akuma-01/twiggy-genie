import type { Express } from 'express'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { authenticate } from './auth.ts'
import { execute, tools, hasTool } from './tools.ts'
import { log } from './config.ts'
import type { Result } from '../shared/types.ts'
export function commerceRoutes(app: Express) {
  app.post('/api/tools/:name', async (req, res) => {
    const { user } = await authenticate(req)
    const result = await execute(user, req.params.name, req.body, res.locals.requestId)
    res.status(result.ok ? 200 : result.code === 'INVALID_INPUT' ? 400 : 409).json(result)
  })
  app.all('/mcp', async (req, res) => {
    const { user } = await authenticate(req, true)
    if (req.method !== 'POST') {
      res.set('Allow', 'POST').status(405).end()
      return
    }
    const server = new McpServer({ name: 'twiggy-genie', version: '1.0.0' })
    for (const [name, spec] of Object.entries(tools)) {
      server.registerTool(name, spec, async (args) => {
        let result: Result
        try {
          result = await execute(user, name, args, res.locals.requestId)
        } catch (err) {
          log.error(
            { id: res.locals.requestId, tool: name, type: err instanceof Error ? err.name : 'error' },
            'tool failure',
          )
          result = {
            ok: false,
            code: 'INTERNAL_ERROR',
            message: 'Unable to verify this request. Check cart and orders before trying again.',
          }
        }
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          structuredContent: { ...result },
          isError: !result.ok,
        }
      })
    }
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    })
    res.once('close', () => {
      void server.close().catch(() => {})
    })
    await server.connect(transport)
    await transport.handleRequest(req, res, req.body)
  })
}
export async function connect(url: string, token: string) {
  const client = new Client({ name: 'twiggy-genie-web', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL('/mcp', url), {
    requestInit: { headers: { Authorization: 'Bearer ' + token }, redirect: 'error' },
  })
  try {
    await client.connect(transport, { timeout: 5000 })
  } catch (err) {
    await client.close()
    throw err
  }
  return {
    close: () => client.close(),
    async call(name: string, args: Record<string, unknown>): Promise<Result> {
      if (!hasTool(name)) throw Error('Unknown MCP tool')
      const response = await client.callTool({ name, arguments: args }, undefined, { timeout: 6500 })
      const parsed = tools[name].outputSchema.safeParse(response.structuredContent)
      if (!parsed.success)
        return {
          ok: false,
          code: 'TOOL_ERROR',
          message: 'Unable to verify the tool result. Check the cart before trying again.',
        }
      return parsed.data as Result
    },
  }
}
