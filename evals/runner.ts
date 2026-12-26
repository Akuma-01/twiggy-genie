import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { writeReport, type Run } from './report.ts'
import type { Result } from './execute.ts'

const { values } = parseArgs({
  options: {
    ids: { type: 'string' },
    limit: { type: 'string' },
    concurrency: { type: 'string', default: '1' },
    base: { type: 'string', default: process.env.BASE_URL || 'http://localhost:3000' },
    out: { type: 'string' },
    report: { type: 'boolean' },
  },
})
const subset = values.ids !== undefined || values.limit !== undefined
const dir = values.out ?? (subset ? '.local/evals' : 'evals/reports')
const resultsPath = join(dir, 'results.jsonl')
const configPath = join(dir, 'run.json')
function bounded(value: string, max: number, option: string) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > max)
    throw Error(`${option} must be an integer from 1 to ${max}`)
  return n
}

async function execute() {
  const { intents } = await import('./catalogue.ts')
  const { evaluate } = await import('./execute.ts')
  const ids = values.ids?.split(',').map((id) => bounded(id, intents.length, 'id'))
  const concurrency = bounded(values.concurrency, 8, 'concurrency')
  const limit = bounded(values.limit ?? String(intents.length), intents.length, 'limit')
  const queue = intents.filter((i) => !ids || ids.includes(i.id)).slice(0, limit)
  const url = new URL(values.base)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw Error('--base requires a bare HTTPS origin or HTTP loopback')
  const run: Run = {
    date: new Date().toISOString(),
    concurrency,
    target: local ? 'loopback' : 'remote',
    dataset: 'twiggy_genie_v1',
  }
  const results: Result[] = []
  async function worker() {
    for (let i = queue.shift(); i; i = queue.shift()) {
      const row = await evaluate(url.origin, i)
      results.push(row)
      console.log(`#${i.id} ${row.outcome}`, ...row.problems, ...row.violations)
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker))
  results.sort((a, b) => a.id - b.id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(configPath, JSON.stringify(run, null, 2) + '\n')
  writeFileSync(resultsPath, results.map((r) => JSON.stringify(r)).join('\n') + '\n')
  return { results, run }
}

const { results, run } = values.report
  ? {
      results: readFileSync(resultsPath, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Result),
      run: JSON.parse(readFileSync(configPath, 'utf8')) as Run,
    }
  : await execute()
const summary = writeReport(dir, results, run)
console.log(`${summary.passed}/${summary.attempted} passed. See ${join(dir, 'summary.md')}`)
if (summary.failed) process.exitCode = 1
