import { z } from 'zod'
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
  NEXO_CLAUDE_CA_PEM: optional,
  NEXO_ENABLE_CLAUDE_CODES: z.enum(['true', 'false', '1']).default('false'),
  NEXO_CLAUDE_MONTHLY_FALLBACK_CENTS: count('0'),
  NEXO_BROWSER_URL: optionalUrl,
  NEXO_BROWSER_CA_PEM: optional,
  NEXO_BROWSER_FULL_URL: optionalUrl,
  NEXO_BROWSER_FULL_CA_PEM: optional,
  NEXO_BROWSER_HMAC_KEY: optional.refine(value => value === undefined || value.length >= 32, 'Delegación HMAC demasiado corta'),
  NEXO_ANTHROPIC_VERTEX_LOCATION: z.string().default('global'),
  NEXO_WORKSPACE_BUCKET: optional,
  NEXO_WORKSPACE_ENDPOINT: optional,
  NEXO_WORKSPACE_IMAGE: optional,
  NEXO_PROJECT_DELIVERY: z.enum(['true', 'false']).default('false'),
  NEXO_OUTPUT_BUCKET: optional,
  NEXO_EMAIL_SECRET: optional,
  NEXO_NOTIFICATION_ORIGIN: optionalUrl,
  NEXO_VAPID_PUBLIC_KEY: optional,
  NEXO_VAPID_PRIVATE_KEY: optional,
  NEXO_VAPID_SUBJECT: optional,
  NEXO_GOOGLE_OAUTH_CLIENT_ID: optional,
  NEXO_GOOGLE_OAUTH_CLIENT_SECRET: optional,
  NEXO_GOOGLE_OAUTH_REDIRECT_URI: optionalUrl,
  NEXO_SLACK_OAUTH_CLIENT_ID: optional,
  NEXO_SLACK_OAUTH_CLIENT_SECRET: optional,
  NEXO_SLACK_OAUTH_REDIRECT_URI: optionalUrl,
  NEXO_CONNECTOR_STATE_SECRET: optional,
  NEXO_OAUTH_STATE_SECRET: optional,
  NEXO_SERVICE_URL: optionalUrl,
  NEXO_TASK_INVOKER: optional,
  NEXO_TASK_QUEUE: optional,
  NEXO_MISSION_QUEUE: optional,
  NEXO_WEBHOOK_TOPIC: optional,
  NEXO_ROUTINE_WEBHOOK_SECRET: optional,
  NEXO_ENABLE_SITE_RELEASE: z.enum(['true', 'false']).default('false'),
  NEXO_WEB_DIR: z.string().default('web'),
  NEXO_MAX_OUTPUT_TOKENS: count('16000', 1),
})

export function loadConfig(values: NodeJS.ProcessEnv = process.env) {
  const env = schema.parse(values)
  const authConfig = authConfiguration(env)
  const memoryMode = env.NEXO_STORE === 'memory'
  const scriptedMode = env.NEXO_MODEL === 'scripted'
  if (env.NODE_ENV === 'production' && (memoryMode || scriptedMode)) throw new Error('Memoria y scripted no están permitidos en producción.')
  if (env.NODE_ENV === 'production' && !env.NEXO_ENTRYPOINT) throw new Error('Producción requiere NEXO_ENTRYPOINT=web o callbacks.')
  if (env.NODE_ENV === 'production' && env.NEXO_ENTRYPOINT === 'web' && env.NEXO_BROWSER_FULL_URL && !env.NEXO_BROWSER_HMAC_KEY) {
    throw new Error('El navegador aislado requiere la delegación HMAC de F5.')
  }
  if (scriptedMode && !memoryMode) throw new Error('NEXO_MODEL=scripted requiere NEXO_STORE=memory.')
  return { env, authConfig, project: env.GOOGLE_CLOUD_PROJECT, storeMode: env.NEXO_STORE, modelMode: env.NEXO_MODEL,
    memoryMode, scriptedMode, localMode: memoryMode && scriptedMode, localAccess: authConfig.local }
}
export type Config = ReturnType<typeof loadConfig>
