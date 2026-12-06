import type { Firestore } from '@google-cloud/firestore'
import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'
import { Problem } from './mission.ts'
import { quotaKey } from './plans.ts'

const providers = ['gmail', 'google_calendar', 'google_drive', 'slack'] as const
const text = z.string().optional()
const time = z.number().optional()
const memory = z.object({ id: text, text, source: text, createdAt: time, lastUsedAt: time })
const suggestion = z.object({ id: text, position: time, topic: text, title: text, choice: text })
const review = z.object({ enabled: z.boolean().optional(), nextAt: time.nullable(), run: time })
const preferences = z.object({
  attention: z.boolean().optional(), completed: z.boolean().optional(), failed: z.boolean().optional(), budget: z.boolean().optional(),
})
const alert = z.object({ id: text, kind: text, decision: z.object({ id: text, version: time }).optional(),
  body: text, at: time, phase: text, opened: z.boolean().optional(),
})
const inbox = z.object({ cursor: time, lastSent: time.nullable(), nextAt: time.nullable(), alerts: z.array(alert) })
const connection = z.object({ provider: z.enum(providers), status: z.enum(['connected', 'disconnected', 'error']),
  scopes: z.array(z.string()), accountEmail: text, accountLabel: text, connectedAt: time, updatedAt: time,
})

function project<T>(schema: z.ZodType<T>, rows: FirebaseFirestore.QueryDocumentSnapshot[]) {
  return rows.flatMap(row => {
    const result = schema.safeParse(row.data())
    return result.success ? [result.data] : []
  })
}

const auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' })
async function deleteOAuthSecret(name: string) {
  await auth.request({ url: 'https://secretmanager.googleapis.com/v1/' + name, method: 'DELETE', timeout: 8000 })
}

export class F2AccountData {
  private readonly db: Firestore
  private readonly prefix: string
  private readonly projectId: string
  private readonly deleteSecret: typeof deleteOAuthSecret
  private readonly oauthConfigured: boolean
  constructor(
    db: Firestore, prefix: string, projectId: string, deleteSecret = deleteOAuthSecret,
    oauthConfigured = Boolean(process.env.NEXO_GOOGLE_OAUTH_CLIENT_ID || process.env.NEXO_SLACK_OAUTH_CLIENT_ID),
  ) {
    this.db = db; this.prefix = prefix; this.projectId = projectId
    this.deleteSecret = deleteSecret; this.oauthConfigured = oauthConfigured
  }

  private user(uid: string) { return this.db.collection(this.prefix + 'nexo_users_v1').doc(quotaKey(uid)) }
  private profile(uid: string) { return this.db.collection(this.prefix + 'nexo_notification_profiles_v1').doc(quotaKey(uid)) }
  private outbox(uid: string) { return this.db.collection(this.prefix + 'nexo_notification_outbox_v1').where('uid', '==', uid).get() }
  private connections(uid: string) { return this.db.collection(this.prefix + 'nexo_user_connections_v1').where('userId', '==', uid).get() }

  async export(uid: string) {
    const user = this.user(uid)
    const [meta, memories, suggestions, profile, outbox, connections] = await Promise.all([
      user.get(), user.collection('memory').get(), user.collection('suggestions').get(),
      this.profile(uid).get(), this.outbox(uid), this.connections(uid),
    ])
    const name = text.safeParse(meta.get('name')).data
    return {
      memoryProfile: name === undefined ? null : { name },
      memories: project(memory, memories.docs),
      review: { settings: review.safeParse(meta.get('review')).data ?? null, suggestions: project(suggestion, suggestions.docs) },
      notifications: {
        preferences: preferences.safeParse(profile.get('preferences')).data ?? null,
        outbox: outbox.docs.map(doc => ({
          missionId: doc.id,
          ...inbox.safeParse(doc.data()).data,
        })),
      },
      connections: project(connection, connections.docs),
    }
  }

  async erase(uid: string) {
    const [connections, outbox] = await Promise.all([this.connections(uid), this.outbox(uid)])
    // F2 saves the secret before its Firestore record, so also check for unlinked credentials.
    if (this.oauthConfigured || !connections.empty) for (const provider of providers) {
      const id = 'nexo-agente-conn-' + quotaKey(uid).slice(0, 16) + '-' + provider.replace(/_/g, '-')
      try { await this.deleteSecret('projects/' + this.projectId + '/secrets/' + id) }
      catch (error) {
        const failure = error as { status?: number; response?: { status?: number } } | undefined
        if ((failure?.response?.status ?? failure?.status) !== 404)
          throw new Problem(503, 'No se pudieron eliminar las credenciales OAuth. Vuelve a intentarlo.')
      }
    }
    await this.db.recursiveDelete(this.user(uid))
    await this.profile(uid).delete()
    for (const row of [...outbox.docs, ...connections.docs]) await row.ref.delete()
  }
}
