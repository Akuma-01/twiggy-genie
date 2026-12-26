import dotenv from 'dotenv'
import { z } from 'zod'
import pino from 'pino'
dotenv.config({ quiet: true })
export const env = z
  .object({
    DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//),
    NODE_ENV: z.enum(['production', 'development', 'test']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    PUBLIC_URL: z.url({ protocol: /^https?$/ }).default('http://localhost:3000'),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(4).default(0),
    CONFIRM_SECONDS: z.coerce.number().int().min(1).max(900).default(300),
    SIMULATION_SECONDS: z.coerce.number().int().min(4).max(86400).default(90),
    LOG_LEVEL: z
      .enum(['debug', 'info', 'warn', 'error', 'silent'])
      .default(process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
    LLM_PROVIDER: z.enum(['local', 'groq']).default('local'),
    WEATHER_ENABLED: z.enum(['true', 'false']).default('false'),
    GROQ_API_KEY: z.string().optional(),
  })
  .parse(process.env)
if (env.LLM_PROVIDER === 'groq' && !env.GROQ_API_KEY) throw Error('GROQ_API_KEY required for groq')
export const production = env.NODE_ENV === 'production'
if (production && !env.PUBLIC_URL.startsWith('https://'))
  throw Error('Production requires HTTPS PUBLIC_URL')
export const log = pino({ level: env.LOG_LEVEL })
