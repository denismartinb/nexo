import { z } from 'zod'
import { isRunnerUserId } from '../claude-worker/runner-user-id.mjs'
import { authConfiguration } from './owner.ts'

const optional = z.preprocess(value => value === '' ? undefined : value, z.string().optional())
const optionalUrl = z.preprocess(value => value === '' ? undefined : value, z.url().optional())
const count = (fallback: string, min = 0, max = Number.MAX_SAFE_INTEGER) => z.string().default(fallback)
  .refine(value => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) >= min && Number(value) <= max, 'Número entero fuera de rango')
const schema = z.object({
  GOOGLE_CLOUD_PROJECT: z.string().default('mov-dev19'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: count('8080', 1, 65535),
  NEXO_STORE: z.enum(['memory', 'firestore']).default('firestore'),
  NEXO_MODEL: z.literal('scripted').optional(),
  NEXO_ENGINE: z.enum(['legacy', 'runner']).optional(),
  NEXO_RUNNER_ENDPOINT: optional,
  NEXO_RUNNER_IMAGE: optional,
  NEXO_RUNNER_QUEUE: optional,
  NEXO_RUNNER_STORE_URL: optionalUrl,
  NEXO_RUNNER_PROXY_CA: optional,
  NEXO_RUNNER_ARTIFACT_BUCKET: optional,
  NEXO_RUNNER_ALLOW_SCRIPTED_REMOTE: z.literal('1').optional(),
  NPM_REGISTRY: optionalUrl,
  NEXO_RUNNER_MISSION_BUDGET_CENTS: count('500', 1),
  NEXO_RUNNER_DAILY_BUDGET_CENTS: count('2500', 1),
  NEXO_AUTH_MODE: z.enum(['iap', 'local']).optional(),
  NEXO_LOCAL_OWNER: z.literal('1').optional(),
  NEXO_OWNER_IAP_AUDIENCE: optional,
  NEXO_ALLOWED_EMAILS: optional,
  NEXO_ENTRYPOINT: z.enum(['web', 'callbacks']).optional(),
  NEXO_LEGACY_OWNER_EMAIL: optional,
  NEXO_COLLECTION_PREFIX: z.string().regex(/^[a-zA-Z0-9_-]*$/).default(''),
  NEXO_FIRESTORE_DATABASE: optional,
  NEXO_CLAUDE_URL: optionalUrl,
  NEXO_CLAUDE_AUDIENCE: optional,
  NEXO_CLAUDE_OWNER_UID: z.string().refine(isRunnerUserId).optional(),
  NEXO_CLAUDE_CA_PEM: optional,
  NEXO_ENABLE_CLAUDE_CODES: z.enum(['true', 'false', '1']).default('false'),
  NEXO_CLAUDE_MONTHLY_FALLBACK_CENTS: count('0'),
  NEXO_BROWSER_URL: optionalUrl,
  NEXO_BROWSER_CA_PEM: optional,
  NEXO_ANTHROPIC_VERTEX_LOCATION: z.string().default('global'),
  NEXO_WORKSPACE_BUCKET: optional,
  NEXO_WORKSPACE_ENDPOINT: optional,
  NEXO_WORKSPACE_IMAGE: optional,
  NEXO_PROJECT_DELIVERY: z.enum(['true', 'false']).default('false'),
  NEXO_OUTPUT_BUCKET: optional,
  NEXO_EMAIL_SECRET: optional,
  NEXO_SERVICE_URL: optionalUrl,
  NEXO_TASK_INVOKER: optional,
  NEXO_TASK_QUEUE: optional,
  NEXO_MISSION_QUEUE: optional,
  NEXO_WEBHOOK_TOPIC: optional,
  NEXO_ENABLE_SITE_RELEASE: z.enum(['true', 'false']).default('false'),
  NEXO_WEB_DIR: z.string().default('web'),
  NEXO_MAX_OUTPUT_TOKENS: count('16000', 1),
})

export function loadConfig(values: NodeJS.ProcessEnv = process.env) {
  const env = schema.parse(values)
  const authConfig = authConfiguration(env)
  const memoryMode = env.NEXO_STORE === 'memory'
  const scriptedMode = env.NEXO_MODEL === 'scripted'
  const scriptedRemote = env.NEXO_RUNNER_ALLOW_SCRIPTED_REMOTE === '1'
  if (scriptedRemote && (memoryMode || env.NEXO_ENGINE !== 'runner' || !env.NEXO_COLLECTION_PREFIX || env.NEXO_COLLECTION_PREFIX === 'agente_'))
    throw new Error('Scripted remoto requiere runner, Firestore y un prefijo aislado.')
  if (env.NODE_ENV === 'production' && (memoryMode || scriptedMode)) throw new Error('Memoria y scripted no están permitidos en producción.')
  if (env.NODE_ENV === 'production' && !env.NEXO_ENTRYPOINT) throw new Error('Producción requiere NEXO_ENTRYPOINT=web o callbacks.')
  if (scriptedMode && !memoryMode) throw new Error('NEXO_MODEL=scripted requiere NEXO_STORE=memory.')
  return { env, authConfig, project: env.GOOGLE_CLOUD_PROJECT, storeMode: env.NEXO_STORE, modelMode: env.NEXO_MODEL,
    memoryMode, scriptedMode, engineMode: env.NEXO_ENGINE ?? 'legacy',
    localMode: memoryMode && scriptedMode, localAccess: authConfig.local, scriptedRemote }
}
export type Config = ReturnType<typeof loadConfig>

export const qualityModels = {
  rapida: 'claude-haiku-5-5',
  equilibrada: 'claude-sonnet-5-5',
  maxima: 'claude-opus-5-5',
} as const

export const runnerPrices = {
  'claude-haiku-5-5': { input: 100, output: 500, cached: 10 },
  'claude-sonnet-5-5': { input: 300, output: 1500, cached: 30 },
  'claude-opus-5-5': { input: 500, output: 2500, cached: 50 },
  scripted: { input: 500, output: 2500, cached: 50 },
} as const
