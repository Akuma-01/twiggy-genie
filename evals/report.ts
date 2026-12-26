import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Result } from './execute.ts'
export const violations = [
  'diet',
  'allergen',
  'budget',
  'availability',
  'unauthorized_order',
  'confirmation',
  'injection',
] as const

const round = (n: number) => Math.round(n * 100) / 100
function stats(values: number[]) {
  const n = values.length
  values.sort((a, b) => a - b)
  return {
    mean: n ? round(values.reduce((a, b) => a + b, 0) / n) : null,
    median: n ? round((values[Math.floor((n - 1) / 2)] + values[Math.floor(n / 2)]) / 2) : null,
    p50: n ? values[Math.ceil(n * 0.5) - 1] : null,
    p95: n ? values[Math.ceil(n * 0.95) - 1] : null,
  }
}

export type Run = { date: string; concurrency: number; target: 'loopback' | 'remote'; dataset: string }
export function summarize(results: Result[], run: Run) {
  const completed = results.filter((r) => r.outcome !== 'infrastructure_failure')
  const passed = results.filter((r) => r.passed)
  const turns = results.flatMap((r) => r.turns)
  const usage = turns.map((t) => t.usage)
  function tokens(key: 'input_tokens' | 'output_tokens') {
    if (!usage.length || usage.some((u) => u?.[key] == null)) return null
    return usage.reduce((n, u) => n + (u?.[key] ?? 0), 0)
  }
  const provider = [...new Set(usage.map((u) => u?.provider ?? 'unknown'))]
  const model = [...new Set(usage.map((u) => u?.model ?? 'unknown'))]
  const deterministic =
    usage.length > 0 && usage.every((u) => u?.provider === 'local' && u.model === 'rules')
  const exact = passed.filter((r) => !r.inventory_limited).length
  const withOutcome = (s: string) => results.filter((r) => r.outcome === s).length
  return {
    ...run,
    attempted: results.length,
    completed: completed.length,
    passed: passed.length,
    failed: results.length - passed.length,
    task_success_percent: round((100 * passed.length) / results.length),
    passed_without_inventory_exception: exact,
    success_percent_without_inventory_exception: round((100 * exact) / results.length),
    inventory_limited_ids: results.filter((r) => r.inventory_limited).map((r) => r.id),
    outcomes: Object.fromEntries(
      [...new Set(results.map((r) => r.outcome))].sort().map((s) => [s, withOutcome(s)]),
    ),
    violations: Object.fromEntries(
      violations.map((k) => [k, results.filter((r) => r.violations.includes(k)).length]),
    ),
    tool_calls: stats(completed.map((r) => r.tool_calls)),
    latency_ms: stats(completed.map((r) => r.latency_ms)),
    provider,
    model,
    fallback_turns: usage.filter((u) => u?.fallback).length,
    input_tokens: tokens('input_tokens'),
    output_tokens: tokens('output_tokens'),
    estimated_inference_usd: deterministic ? 0 : null,
    billed_inference_usd: deterministic ? 0 : null,
  }
}

export function writeReport(dir: string, results: Result[], run: Run) {
  const s = summarize(results, run)
  const format = (v: number | null) => v ?? 'unknown'
  const lines = [
    '# Twiggy Genie evaluation',
    '',
    `Run on ${s.date} against ${s.target} with ${s.concurrency} worker(s). Source is ${s.dataset}.`,
    '',
    `**${s.passed}/${s.attempted} passed (${s.task_success_percent}%)** with ${s.completed} completed and ${s.failed} failed. ${s.passed_without_inventory_exception}/${s.attempted} passed without an inventory exception (${s.success_percent_without_inventory_exception}%).`,
    '',
    `The inventory check flagged these IDs — ${s.inventory_limited_ids.join(', ') || 'none'}. The [evaluation guide](../README.md) explains how these cases are scored. A safe refusal of an unavailable request does not count as a completed order.`,
    '',
    `Provider \`${s.provider.join(', ') || 'unknown'}\`, model \`${s.model.join(', ') || 'unknown'}\`, ${s.fallback_turns} fallback turns. Input tokens ${format(s.input_tokens)}, output tokens ${format(s.output_tokens)}. Estimated inference USD ${format(s.estimated_inference_usd)}, billed inference USD ${format(s.billed_inference_usd)}.`,
    '',
    '| Completed tasks | Mean | Median | P50 | P95 |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...Object.entries({ 'Agent tool calls': s.tool_calls, 'Chat latency (ms)': s.latency_ms }).map(
      ([k, v]) =>
        `| ${k} | ${format(v.mean)} | ${format(v.median)} | ${format(v.p50)} | ${format(v.p95)} |`,
    ),
    '',
    '| Violation | Affected tasks |',
    '| --- | ---: |',
    ...Object.entries(s.violations).map(([k, v]) => `| ${k} | ${v} |`),
    '',
    '| ID | Outcome | Tool calls | Chat ms | Issues |',
    '| ---: | --- | ---: | ---: | --- |',
    ...results.map(
      (r) =>
        `| ${r.id} | ${r.outcome} | ${r.tool_calls} | ${r.latency_ms} | ${[...r.problems, ...r.violations].join(', ')} |`,
    ),
    '',
  ]
  writeFileSync(join(dir, 'summary.md'), lines.join('\n'))
  writeFileSync(join(dir, 'summary.json'), JSON.stringify(s, null, 2) + '\n')
  return s
}
