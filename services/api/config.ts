import { z } from 'zod'
import { isRunnerUserId } from '../claude-worker/runner-user-id.mjs'
import { authConfiguration } from './owner.ts'

export const qualityModels = {
  rapida: 'claude-haiku-5-5',
  equilibrada: 'claude-sonnet-5-5',
  maxima: 'claude-opus-5-5',
} as const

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
  NEXO_RUNNER_NAMESPACE: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/).default('nexo-agente-runner'),
  NEXO_RUNNER_IMAGE: optional,
  NEXO_RUNNER_BALANCED_MODEL: z.enum(Object.values(qualityModels)).optional(),
  NEXO_RUNNER_QUEUE: optional,
  NEXO_RUNNER_STORE_URL: optionalUrl,
  NEXO_RUNNER_PROXY_CA: optional,
  NEXO_RUNNER_ARTIFACT_BUCKET: optional,
  NEXO_PROJECT_BUILDS_BUCKET: optional,
  NEXO_APP_ORIGIN: optionalUrl,
  NEXO_PREVIEW_ORIGIN: optionalUrl,
  NEXO_PREVIEW_SIGNING_KEY: optional,
  NEXO_PDF_RENDERER_URL: optionalUrl,
  NEXO_COLLAB_URL: optionalUrl,
  NEXO_COLLAB_SECRET: optional,
  NEXO_SITES_DOMAIN: optional,
  NEXO_SITES_ORIGIN: optional,
  NEXO_SITES_CAPTCHA_AUTH: z.enum(['api-key', 'iam']).optional(),
  NEXO_SITES_CAPTCHA_SITE_KEY: optional,
  NEXO_SITES_CAPTCHA_API_KEY: optional,
  NEXO_SITES_CAPTCHA_SECRET: optional,
  NEXO_SITES_BUCKET: optional,
  NEXO_SITES_URL_MAP: optional,
  NEXO_RUNNER_ALLOW_SCRIPTED_REMOTE: z.literal('1').optional(),
  NPM_REGISTRY: optionalUrl,
  NEXO_RUNNER_MISSION_BUDGET_CENTS: count('500', 1),
  NEXO_RUNNER_DAILY_BUDGET_CENTS: count('2500', 1),
  NEXO_AUTH_MODE: z.enum(['iap', 'local', 'identity']).optional(),
  NEXO_IDENTITY_API_KEY: optional,
  NEXO_GOOGLE_CLIENT_ID: optional,
  NEXO_PUBLIC_ORIGIN: optionalUrl,
  NEXO_INVITE_HASHES: optional,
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
  NEXO_BROWSER_CAPTURE_BUCKET: optional,
  NEXO_BROWSER_BUCKET: optional,
  NEXO_BROWSER_KMS_RING: optional,
  NEXO_CREDENTIAL_KMS_RING: optional,
  NEXO_CREDENTIAL_COLLECTION_PREFIX: z.string().regex(/^[a-zA-Z0-9_-]+$/).default('agente_'),
  NEXO_BROWSER_AUDIENCE: z.enum(['nexo-browser-worker', 'nexo-agente-browser-worker']).default('nexo-browser-worker'),
  NEXO_BROWSER_HMAC_KEY: z.string().min(32).optional(),
  NEXO_APPROVAL_HMAC_KEY: z.string().min(32).optional(),
  NEXO_BROWSER_FULL_URL: optionalUrl,
  NEXO_BROWSER_FULL_AUDIENCE: optional,
  NEXO_BROWSER_FULL_CA_PEM: optional,
  NEXO_ANTHROPIC_VERTEX_LOCATION: z.string().default('global'),
  NEXO_OPUS_INPUT_MICROS_PER_TOKEN: count('0', 0, 10000),
  NEXO_OPUS_OUTPUT_MICROS_PER_TOKEN: count('0', 0, 10000),
  NEXO_VERTEX_RATES: z.string().optional().transform((value, ctx) => {
    if (!value) return {}
    try {
      return z.record(z.string(), z.object({ input: z.number().positive(), output: z.number().positive() }).strict()).parse(JSON.parse(value))
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Configura las tarifas Vertex por modelo como objetos input/output.' })
      return z.NEVER
    }
  }),
  NEXO_WORKSPACE_BUCKET: optional,
  NEXO_WORKSPACE_ENDPOINT: optional,
  NEXO_WORKSPACE_IMAGE: optional,
  NEXO_WORKSPACE_NAMESPACE: optional,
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
  NEXO_CALLBACKS_OIDC_AUDIENCE: optionalUrl,
  NEXO_TASK_INVOKER: optional,
  NEXO_TASK_QUEUE: optional,
  NEXO_MISSION_QUEUE: optional,
  NEXO_WEBHOOK_TOPIC: optional,
  NEXO_ROUTINE_WEBHOOK_SECRET: optional,
  NEXO_ENABLE_SITE_RELEASE: z.enum(['true', 'false']).default('false'),
  NEXO_WEB_DIR: z.string().default('web'),
  NEXO_MAX_OUTPUT_TOKENS: count('16000', 1),
  // Banderas v2.2 (flags.ts): «router.shadow=shadow,email.self=on» y apagado inmediato «email.self,team.live» o «*».
  NEXO_FLAGS: optional,
  NEXO_FLAGS_KILL: optional,
  // P04 (model-availability.ts): lista fija de modelos disponibles («claude-opus-5-5,claude-haiku-5-5») y cada cuánto se sondea.
  NEXO_MODELS_AVAILABLE: optional,
  NEXO_MODELS_PROBE_MINUTES: count('360', 15),
})

export function loadConfig(values: NodeJS.ProcessEnv = process.env) {
  const { NEXO_VERTEX_RATES: vertexRates, ...env } = schema.parse(values)
  const callbacks = env.NEXO_ENTRYPOINT === 'callbacks'
  const authConfig = callbacks ? { local: false, allowedEmails: [] } : authConfiguration(env)
  const identityMode = !callbacks && env.NEXO_AUTH_MODE === 'identity'
  const memoryMode = env.NEXO_STORE === 'memory'
  const scriptedMode = env.NEXO_MODEL === 'scripted'
  if (Boolean(env.NEXO_BROWSER_BUCKET) !== Boolean(env.NEXO_BROWSER_KMS_RING) ||
      (env.NEXO_BROWSER_BUCKET && !/^nexo-agente-browser-[a-z0-9-]{1,48}$/.test(env.NEXO_BROWSER_BUCKET)) ||
      (env.NEXO_BROWSER_KMS_RING && !/^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/keyRings\/nexo-agente-browser(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(env.NEXO_BROWSER_KMS_RING)))
    throw new Error('Configura juntos el bucket y el llavero del navegador aislado.')
  const scriptedRemote = env.NEXO_RUNNER_ALLOW_SCRIPTED_REMOTE === '1'
  if (scriptedRemote && (memoryMode || env.NEXO_ENGINE !== 'runner' || !env.NEXO_COLLECTION_PREFIX || env.NEXO_COLLECTION_PREFIX === 'agente_'))
    throw new Error('Scripted remoto requiere runner, Firestore y un prefijo aislado.')
  if (env.NODE_ENV === 'production' && (memoryMode || scriptedMode)) throw new Error('Memoria y scripted no están permitidos en producción.')
  if (env.NODE_ENV === 'production' && !env.NEXO_ENTRYPOINT) throw new Error('Producción requiere NEXO_ENTRYPOINT=web o callbacks.')
  if (callbacks && env.NODE_ENV === 'production' && !env.NEXO_APPROVAL_HMAC_KEY) throw new Error('Callbacks requiere NEXO_APPROVAL_HMAC_KEY.')
  if (env.NODE_ENV === 'production' && env.NEXO_ENTRYPOINT === 'web' && env.NEXO_BROWSER_FULL_URL && !env.NEXO_BROWSER_HMAC_KEY) {
    throw new Error('El navegador aislado requiere la delegación HMAC de F5.')
  }
  if (scriptedMode && !memoryMode) throw new Error('NEXO_MODEL=scripted requiere NEXO_STORE=memory.')
  if (env.NEXO_ENTRYPOINT === 'web' && env.NEXO_ENGINE === 'runner' && env.NEXO_PROJECT_BUILDS_BUCKET &&
      (!env.NEXO_COLLECTION_PREFIX.startsWith('agente_') || !env.NEXO_APP_ORIGIN || !env.NEXO_PREVIEW_ORIGIN ||
       !env.NEXO_PREVIEW_SIGNING_KEY || !env.NEXO_RUNNER_ARTIFACT_BUCKET)) throw new Error('La configuración de proyectos del Runner está incompleta.')
  return { env, vertexRates, authConfig, project: env.GOOGLE_CLOUD_PROJECT, storeMode: env.NEXO_STORE, modelMode: env.NEXO_MODEL,
    memoryMode, scriptedMode, identityMode, engineMode: env.NEXO_ENGINE ?? 'legacy', localMode: memoryMode && scriptedMode, localAccess: authConfig.local, scriptedRemote }
}
export type Config = ReturnType<typeof loadConfig>
// Los precios viven en MODELS (packages/contracts/src/router.ts); ver model-calls.ts.
