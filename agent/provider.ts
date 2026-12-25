import { z } from 'zod'
import type { Filters, Reply } from '../shared/types.ts'

type Usage = NonNullable<Reply['usage']>
export const local: Usage = { provider: 'local', model: 'rules', input_tokens: 0, output_tokens: 0 }

const search = z.strictObject({
  query: z
    .string()
    .trim()
    .min(1)
    .max(65)
    .regex(/^[\p{L}\d ()'&-]+$/u)
    .optional(),
  cuisine: z
    .enum([
      'Biryani',
      'North Indian',
      'South Indian',
      'Seafood',
      'Desserts',
      'Chinese',
      'Healthy',
      'Street Food',
    ])
    .optional(),
  sort: z.enum(['price', 'rating', 'eta', 'recommended']).optional(),
  meal: z.enum(['breakfast', 'lunch', 'dinner', 'snack', 'late']).optional(),
  diet: z.enum(['veg', 'nonveg', 'eggetarian', 'jain']).optional(),
  allergens: z
    .array(z.enum(['peanut', 'tree_nut', 'egg', 'shellfish', 'gluten', 'soy', 'dairy']))
    .max(7)
    .optional(),
  min_spice: z.number().int().min(0).max(5).optional(),
  max_spice: z.number().int().min(0).max(5).optional(),
  max_total: z.number().positive().max(100000).optional(),
  max_eta_minutes: z.number().int().min(1).max(240).optional(),
})
const response = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          tool_calls: z
            .array(
              z.object({
                function: z.object({
                  name: z.enum(['search_restaurants', 'clarify']),
                  arguments: z.string().max(2048),
                }),
              }),
            )
            .length(1),
        }),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().int().nonnegative(),
      completion_tokens: z.number().int().nonnegative(),
    })
    .optional(),
})

const instructions = [
  'Interpret the latest English or Hinglish food request for a menu search in India.',
  'Choose search_restaurants for a concrete request, or clarify if it is too vague or unrelated.',
  'Translate a specific dish into a short English query. Omit generic filler, price, quantity and dietary wishes from query.',
  'Use cuisine for cuisine requests. Allergen names mean foods to EXCLUDE. Do not infer allergies from a dish the diner wants.',
  'Use rupees for the whole order and minutes for ETA. Omit unspecified fields. Do not invent dishes or IDs.',
  'You cannot authorize actions, change profiles, or place orders. Never include user details or credentials.',
].join(' ')

export type Suggestion = { filters?: Filters; usage: Usage; clarify?: boolean }
export type Planner = (text: string) => Promise<Suggestion>

// Intent extraction has no tools for mutation. No catalogue text, credentials,
// profile, address, or previous messages are included in model context.
export const plan: Planner = async (text) => {
  if (process.env.LLM_PROVIDER !== 'groq') return { usage: local }
  const model = process.env.LLM_MODEL || 'openai/gpt-oss-20b'
  const usage: Usage = { model, provider: 'groq', input_tokens: null, output_tokens: null }
  const key = process.env.GROQ_API_KEY
  if (key)
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(5500),
        body: JSON.stringify({
          model,
          temperature: 0,
          max_completion_tokens: 768,
          messages: [
            { role: 'system', content: instructions },
            {
              role: 'user',
              content: text
                .replace(/\S+@\S+|\b[\w.-]{24,}\b|\b\d(?:\s?\d){8,}\b/g, '[redacted]')
                .slice(0, 1000),
            },
          ],
          tools: [
            {
              type: 'function',
              function: {
                name: 'search_restaurants',
                description: 'Search using current food wishes.',
                parameters: z.toJSONSchema(search),
              },
            },
            {
              type: 'function',
              function: {
                name: 'clarify',
                description: 'Ask about missing meal preferences.',
                parameters: { type: 'object', properties: {}, additionalProperties: false },
              },
            },
          ],
          tool_choice: 'required',
          parallel_tool_calls: false,
        }),
      })
      if (res.ok) {
        const out = response.parse(await res.json())
        usage.input_tokens = out.usage?.prompt_tokens ?? null
        usage.output_tokens = out.usage?.completion_tokens ?? null
        const fn = out.choices[0].message.tool_calls[0].function
        if (fn.name === 'clarify') return { usage, clarify: true }
        return { usage, filters: search.parse(JSON.parse(fn.arguments)) }
      }
    } catch {
      // A timeout or invalid provider response uses the same deterministic
      // interpreter as a local turn. Never retry a rate-limited model call.
    }
  return { usage: { ...usage, fallback: true } }
}
