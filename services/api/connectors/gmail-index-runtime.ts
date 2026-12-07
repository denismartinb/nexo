import { createHash } from 'node:crypto'
import { GoogleAuth, OAuth2Client } from 'google-auth-library'
import type { Config } from '../config.ts'
import { firestoreDatabaseId } from '../firestore-database.ts'
import { Problem } from '../mission.ts'
import { AnthropicVertex } from '../model.ts'
import type { ConnectorService } from './connector-service.ts'
import { firestoreGmailIndex, GmailIndex, vertexGmailTriage } from './gmail-index.ts'
import { gmailIndexTool } from './mission-tools.ts'

export function gmailIndexRuntime(config: Config, connectors: ConnectorService) {
  const { env, project } = config
  if (env.NEXO_GMAIL_INDEX_ENABLED !== '1') return
  const { NEXO_GMAIL_INDEX_UID: uid, NEXO_GMAIL_INDEX_TOPIC: topic, NEXO_GMAIL_INDEX_SUBSCRIPTION: subscription,
    NEXO_GMAIL_INDEX_QUEUE: queue, NEXO_GMAIL_INDEX_CALLBACK_URL: callback, NEXO_GMAIL_INDEX_PUSH_SA: push,
    NEXO_GMAIL_INDEX_TASK_SA: task, NEXO_GMAIL_INDEX_SCHEDULER_SA: scheduler } = env
  if (config.memoryMode || env.NEXO_COLLECTION_PREFIX !== 'agente_' || !uid || !topic?.startsWith(`projects/${project}/topics/`) ||
      !subscription?.startsWith(`projects/${project}/subscriptions/`) || !queue?.startsWith(`projects/${project}/locations/`) ||
      !callback || !/^https:\/\/[a-z0-9.-]+$/.test(callback) || !push || !task || !scheduler || new Set([push, task, scheduler]).size !== 3) {
    throw new Error('Configuración incompleta del piloto Gmail.')
  }
  const audiences = { push, task, scheduler }
  const idTokens = new OAuth2Client()
  const auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' })
  const index = new GmailIndex({ topic, store: firestoreGmailIndex(project, firestoreDatabaseId(env), uid),
    connection: () => connectors.gmailIndexConnection(uid),
    accessToken: async () => {
      const token = await connectors.resolveValidAccessToken(uid, 'gmail')
      if (token.mode !== 'live') throw new Problem(403, 'Conecta Gmail antes de usar el índice.')
      return token.accessToken
    },
    triage: vertexGmailTriage(new AnthropicVertex({ project, location: 'global', model: 'claude-opus-5-5' })),
  })
  return {
    index, subscription,
    async authenticate(kind: keyof typeof audiences, authorization: string | undefined) {
      const token = /^Bearer (\S+)$/i.exec(authorization ?? '')?.[1]
      if (!token) throw new Problem(401, 'Invocación no autenticada.')
      try {
        const payload = (await idTokens.verifyIdToken({ idToken: token, audience: callback })).getPayload()
        if (payload?.email_verified && payload.email === audiences[kind]) return
      } catch { /* No propagar detalles del token. */ }
      throw new Problem(403, 'Invocación no autorizada.')
    },
    async enqueue(key: string) {
      const name = queue + '/tasks/gmail-index-' + createHash('sha256').update(key).digest('hex')
      try {
        const client = await auth.getClient()
        await client.request({ method: 'POST', url: 'https://cloudtasks.googleapis.com/v2/' + queue + '/tasks', timeout: 5000, retry: false, data: {
          task: { name, dispatchDeadline: '175s', httpRequest: { url: callback + '/internal/gmail-index/sync', httpMethod: 'POST',
            oidcToken: { serviceAccountEmail: task, audience: callback },
          } },
        } })
      } catch (error) {
        if (typeof error === 'object' && error !== null &&
            ('status' in error && error.status === 409 || 'response' in error && (error.response as { status?: number })?.status === 409)) return
        throw new Problem(503, 'No se pudo programar la actualización de Gmail.')
      }
    },
    async listTools(owner: string) {
      return owner === uid && await index.isLinked() ? [gmailIndexTool] : []
    },
    async query(owner: string) {
      if (owner !== uid) throw new Problem(404, 'Índice de Gmail no disponible.')
      return index.read()
    },
    async call(owner: string, input: Record<string, unknown>) {
      if (Object.keys(input).length) throw new Problem(400, 'El índice de Gmail no recibe argumentos.')
      if (owner !== uid || !await index.isLinked()) throw new Problem(404, 'Índice de Gmail no disponible.')
      const result = await index.read()
      const data = result.state === 'not_ready'
        ? { state: 'live', coverage: 'gmail_important_label',
          results: (await connectors.invokeMissionTool(owner, 'gmail.search', { query: 'in:inbox is:important newer_than:14d', maxResults: 10 })).data }
        : result
      return { provider: 'gmail' as const, tool: gmailIndexTool.name, risk: 'read' as const, untrusted: true, data }
    },
  }
}
