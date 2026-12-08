// P22 · Nexo Data, lado de la API (detrás de `apps.data`): entrega el buzón de correo de las apps con el remitente de
// Nexo, clasifica con modelo y tope mensual por app, barre las tareas programadas y da al dueño exportar, borrar y
// decidir quién entra. La pasarela pública solo avisa (`/internal/apps/*`, IAM de Cloud Run): lo que se envía y a quién
// se relee siempre del almacén.
import { randomBytes } from 'node:crypto'
import { Firestore } from '@google-cloud/firestore'
import { AppData, classifyWithCap, deliverOutbox, firestoreAppStore, memoryAppStore, type AppStore } from '../projects/app-data.mjs'
import { firestoreDatabaseId } from './firestore-database.ts'
import type { ModelId } from '../../packages/contracts/src/router.ts'
import { renderSelfEmail, selfMime, type SelfEmailTransport } from './email-self.ts'
import type { ApiModelGate } from './model-gate.ts'

export const APPS_CLASSIFY_MODEL: ModelId = 'claude-haiku-5-5'
export const APPS_CLASSIFY_EFFORT = 'low' as const

type Deps = {
  db?: AppStore
  /** Solo el remitente propio de Nexo: el correo de una app nunca sale del Gmail del dueño. */
  sender?: SelfEmailTransport
  gate?: Pick<ApiModelGate, 'claude'>
  now?: () => number
  log?: (event: Record<string, unknown>) => void
}

export class AppsData {
  readonly db: AppStore
  readonly data: AppData
  private readonly deps: Deps
  constructor(deps: Deps & { db: AppStore }) {
    this.deps = deps
    this.db = deps.db
    // La API no emite sesiones ni códigos (eso es de la pasarela): la clave es de este proceso y no sale de él.
    this.data = new AppData({ db: deps.db, secret: randomBytes(32).toString('hex'), now: deps.now, log: deps.log,
      deliver: (slug, id) => this.deliver(slug, id) })
  }

  async deliver(slug: string, id: string) {
    const sender = this.deps.sender
    return deliverOutbox({ db: this.db, slug, id, now: this.deps.now, log: this.deps.log, send: async email => {
      if (!sender || !await sender.available('')) throw new Error('Remitente de Nexo no configurado.')
      const rendered = renderSelfEmail({ subject: email.subject, body: email.text, missionTitle: new URL(email.appUrl).host })
      return sender.send('', selfMime({ ...rendered, to: email.to }), { ...rendered, to: email.to })
    } })
  }

  async classify(slug: string, text: string) {
    const gate = this.deps.gate
    if (!gate) return { fallback: 'model' }
    return classifyWithCap({ db: this.db, slug, text, now: this.deps.now, call: async ({ system, user }) => {
      const result = await gate.claude({ model: APPS_CLASSIFY_MODEL, effort: APPS_CLASSIFY_EFFORT, system, user, maxTokens: 30,
        timeoutMs: 8_000, purpose: 'apps.classify', missionId: 'app:' + slug })
      return { text: result.text, costMicroCents: result.costMicroCents }
    } })
  }
}

/** Almacén: el mismo Firestore y prefijo que proyectos y sitios, en su propia raíz; en memoria para local y pruebas. */
export function appsDataStore(env: Record<string, string | undefined>, memoryMode: boolean, project: string): AppStore {
  if (memoryMode) return memoryAppStore()
  return firestoreAppStore(new Firestore({ projectId: project, databaseId: firestoreDatabaseId(env) }), (env.NEXO_COLLECTION_PREFIX ?? '') + 'users')
}
