import type { TeamManifest } from '../../packages/contracts/src/router.ts'
import type { ModelReceipt } from './model-calls.ts'
import type { Effort } from '../../packages/contracts/src/router.ts'
import { randomUUID } from 'node:crypto'
import { Firestore, type Query, type Transaction } from '@google-cloud/firestore'
import type { AttentionItem, MissionEvent, MissionMessage, RunnerMission } from '@nexo/contracts'
import type { Milestone } from '@nexo/contracts/v21'
import type { BoundPolicy } from './runner-action.ts'
import type { Config } from './config.ts'
import { firestoreDatabaseId } from './firestore-database.ts'

export type RunnerExecution = { provider: 'gemini' | 'claude-personal' }
export type F1Mission = RunnerMission & {
  execution?: RunnerExecution
  restartCount: number
  retryAt?: number
  progressSeq: number
  startedSeq?: number
  deleteSeq?: number
  attentionSweepAt?: number
  waitSweepAt?: number
  needsDocument?: true
  deferredAttention?: { id: string; until: number }
  requestedQuality?: RunnerMission['quality']
  jobToken?: string
  costMicroCents?: number
  /** P03: recibo por modelo (llamadas, tokens y coste). */
  receipts?: Record<string, ModelReceipt>
  warnedAtBudget?: number
  routineContext?: string
  notificationEmail?: string
  routineNotice?: string
  result?: string
  browserUrl?: string
  browserFrameSequence?: number
  externalApprovalSweepAt?: number
  notificationPending?: { seq: number; kind: 'attention' | 'completed' | 'failed' | 'budget' | 'milestone'; body?: string }
  notificationPendingSeq?: number
  longMission?: true
  lastSeenAt?: number
  lastSeenSeq?: number
  /** P13: 'generated' si el título lo escribió el modelo; 'goal' si es el provisional (los 100 primeros caracteres). */
  titleSource?: 'generated' | 'goal'
  titleTriedAt?: number
  /** P13: último turno del usuario (crear o escribir). No cambia con despertares ni hitos. */
  lastUserTurnAt?: number
  /** P13: los 3 últimos turnos del usuario tras el objetivo, recortados a 300 caracteres. */
  recentTurns?: string[]
  /** P13: embedding de título + objetivo (gemini-embedding-001, 256 dimensiones). Se borra con la misión; no se exporta. */
  embedding?: number[]
  /**
   * P15 · Relanzamiento que provocó un mensaje del usuario, con lo necesario para deshacerlo («Es otra cosa») mientras
   * el Runner no lo haya leído. Se borra al leerlo (`runnerSnapshot`) o al llegar otro mensaje.
   */
  relaunch?: { messageId: string; seq: number; state: F1Mission['state']; restartCount: number; lastUserTurnAt?: number;
    recentTurns?: string[]; waitResolved?: true }
  /** P16 · Dirección del propio usuario, fijada por el servidor al crear (identidad autenticada o la de la rutina). */
  selfEmail?: string
  /** P16 · Lanzamiento en el que ya salió un email propio (uno por ejecución). */
  selfEmailSeq?: number
  /**
   * P17 · Ejecución de una rutina con estado (`routine.state`). En sombra solo se registra y se cierra en el documento
   * de la rutina; encendida, además: modelo y esfuerzo por `pickModel`, tope propio, plan y serie en el contexto,
   * herramienta `routine_record` y fuera de la lista de misiones. `closed` se pone al terminar (una vez).
   */
  /** P24: estimación del equipo al crear y tope que se aplica (`budget.ok`). En sombra solo se registra. */
  budgetPlan?: MissionBudgetPlan
  /** P25: manifiesto de hilos (`team.live`), lo escribe el Runner con `team.updated`. */
  team?: TeamManifest
  routineState?: { id: string; revision: number; mode: 'shadow' | 'on'; first: boolean; effort?: Effort; unattended?: true; grants?: string[]; closed?: 'completed' | 'failed' | 'budget' }
  /** P15 · Misión anterior cuyo objetivo y resultado entran como contexto (`new` con `contextFrom`). */
  contextFrom?: string
}

export type MissionBudgetPlan = { mode: 'shadow' | 'on'; estCents: number; profileCents: number; needsOk: boolean; capCents: number;
  threads: { title: string; estCents: number }[]; asks: number }
export type DailyUsage = { costMicroCents: number; extraCents: number; warnedAtBudget?: number }
export type RunnerPurge = { userId: string; id: string; deletedAt: number; retryAt: number | null; sequences: number[] }
export type StoredAttention = AttentionItem & { reminder?: 1 | 3 | 14; budgetScope?: 'mission' | 'daily'; canRemember?: true }
/**
 * Firestore (sin `ignoreUndefinedProperties`) rechaza un `undefined` en cualquier campo y la transacción entera falla.
 * El almacén en memoria hace lo mismo para que las pruebas lo vean (diagnóstico de la línea base: 500 en cada entrega).
 */
export function assertFirestoreValue(value: unknown, path: string, field = ''): void {
  if (value === undefined) throw new Error(`Firestore no admite undefined: ${path}${field ? ' · ' + field : ''}`)
  if (Array.isArray(value)) value.forEach((item, i) => assertFirestoreValue(item, path, field + '[' + i + ']'))
  else if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
    for (const [key, item] of Object.entries(value)) assertFirestoreValue(item, path, field ? field + '.' + key : key)
}
export const eventKey = (seq: number) => String(seq).padStart(16, '0')

export interface RunnerTransaction {
  get<T>(path: string): Promise<T | undefined>
  set<T extends object>(path: string, value: T): void
  delete(path: string): void
  children<T>(path: string, field: string, equals: unknown): Promise<T[]>
}

type Filter = { field: string; op: FirebaseFirestore.WhereFilterOp; value: unknown }
const active = ['queued', 'running', 'waiting_user', 'waiting_external']
const compare = (actual: unknown, { op, value }: Filter) => {
  if (op === 'in') return (value as unknown[]).includes(actual)
  if (op === '==') return actual === value
  if (op === '<=' || op === '>=') return typeof actual === 'number' && typeof value === 'number' && (op === '<=' ? actual <= value : actual >= value)
  return typeof actual === 'number' && typeof value === 'number' && actual > value
}

export class RunnerStore {
  private db?: Firestore
  private documents = new Map<string, object>()
  private memoryListeners = new Set<(changed: Set<string>) => void>()
  private pending = Promise.resolve()
  private users: string
  private purges: string

  constructor(config: Config) {
    this.users = (config.env.NEXO_COLLECTION_PREFIX ?? '') + 'users'
    this.purges = (config.env.NEXO_COLLECTION_PREFIX ?? '') + 'runnerMissionPurges'
    // ignoreUndefinedProperties: red de seguridad; el almacén en memoria sigue rechazando undefined para verlo en pruebas.
    if (!config.memoryMode) this.db = new Firestore({ projectId: config.project, databaseId: firestoreDatabaseId(config.env), ignoreUndefinedProperties: true })
  }

  user(uid: string) { return this.users + '/' + uid }
  missions(uid: string) { return this.user(uid) + '/missions' }
  mission(uid: string, id: string) { return this.missions(uid) + '/' + id }
  purgePath(id: string) { return this.purges + '/' + id }
  async get<T>(path: string): Promise<T | undefined> {
    return (this.db ? (await this.db.doc(path).get()).data() : structuredClone(this.documents.get(path))) as T | undefined
  }

  async change<T>(update: (tx: RunnerTransaction) => Promise<T>): Promise<T> {
    const db = this.db
    if (db) return db.runTransaction(async (tx: Transaction) => {
      const writes: [string, object | null][] = []
      const result = await update({
        get: async <V>(path: string) => (await tx.get(db.doc(path))).data() as V | undefined,
        set: (path, value) => writes.push([path, value]),
        delete: path => writes.push([path, null]),
        children: async <V>(path: string, field: string, equals: unknown) =>
          (await tx.get(db.collection(path).where(field, '==', equals))).docs.map(doc => doc.data() as V),
      })
      for (const [path, value] of writes) {
        if (value === null) tx.delete(db.doc(path))
        else tx.set(db.doc(path), value)
      }
      return result
    })
    const operation = this.pending.then(async () => {
      const writes = new Map<string, object | null>()
      const result = await update({
        get: path => this.get(path),
        set: (path, value) => { assertFirestoreValue(value, path); writes.set(path, structuredClone(value)) },
        delete: path => writes.set(path, null),
        children: async (path, field, value) => this.memoryQuery(path, [{ field, op: '==', value }]),
      })
      for (const [path, value] of writes) {
        if (value === null) this.documents.delete(path)
        else this.documents.set(path, value)
      }
      for (const listener of this.memoryListeners) listener(new Set(writes.keys()))
      return result
    })
    this.pending = operation.then(() => {}, () => {})
    return operation
  }

  async withWriter<T>(uid: string, id: string, work: (mission: F1Mission) => Promise<T>) {
    const path = this.purgePath(id) + '/writers/' + randomUUID()
    const mission = await this.change(async tx => {
      const current = await tx.get<F1Mission>(this.mission(uid, id))
      if (current) tx.set(path, { startedAt: Date.now() })
      return current
    })
    if (!mission) return
    try { return await work(mission) }
    finally { await this.change(async tx => { tx.delete(path) }) }
  }

  async pendingPurges(at: number) {
    return this.list<RunnerPurge>(this.purges, [{ field: 'retryAt', op: '>', value: 0 }, { field: 'retryAt', op: '<=', value: at }],
      { field: 'retryAt', direction: 'asc', limit: 10 })
  }

  async hasWriters(id: string) {
    const path = this.purgePath(id) + '/writers'
    return this.db ? !(await this.db.collection(path).limit(1).get()).empty : this.memoryQuery(path).length > 0
  }

  async eraseMissionData(uid: string, id: string) {
    const mission = this.mission(uid, id), index = this.user(uid) + '/attention'
    if (this.db) {
      const links = await this.db.collection(index).where('missionId', '==', id).get()
      const shares = await this.db.collection(this.users.slice(0, -'users'.length) + 'nexo_artifact_shares_v1')
        .where('missionId', '==', id).where('uid', '==', uid).get()
      const writer = this.db.bulkWriter()
      const deletions = [...links.docs, ...shares.docs].map(doc => writer.delete(doc.ref))
      await Promise.all([writer.close(), ...deletions])
      await this.db.recursiveDelete(this.db.doc(mission))
    } else await this.change(async tx => {
      for (const path of this.documents.keys()) {
        const link = path.startsWith(index + '/') ? await tx.get<{ missionId: string }>(path) : undefined
        if (path.startsWith(mission + '/') || link?.missionId === id) tx.delete(path)
      }
    })
  }

  private memoryQuery<T>(path: string, filters: Filter[] = []): T[] {
    return [...this.documents].filter(([key, data]) => key.startsWith(path + '/') &&
      !key.slice(path.length + 1).includes('/') && filters.every(filter => compare((data as Record<string, unknown>)[filter.field], filter)))
      .map(([, value]) => structuredClone(value) as T)
  }

  private query(path: string, filters: Filter[]): Query {
    let query: Query = this.db!.collection(path)
    for (const { field, op, value } of filters) query = query.where(field, op, value)
    return query
  }

  async list<T>(path: string, filters: Filter[] = [], order?: { field: string; direction: 'asc' | 'desc'; limit: number }): Promise<T[]> {
    if (this.db) {
      let query = this.query(path, filters)
      if (order) query = query.orderBy(order.field, order.direction).limit(order.limit)
      return (await query.get()).docs.map(doc => doc.data() as T)
    }
    const items = this.memoryQuery<T>(path, filters)
    if (!order) return items
    return items.sort((a, b) => (Number((a as Record<string, unknown>)[order.field]) - Number((b as Record<string, unknown>)[order.field])) *
      (order.direction === 'asc' ? 1 : -1)).slice(0, order.limit)
  }

  async sweepCandidates(at: number) {
    const filters: Filter[] = [
      { field: 'heartbeatAt', op: '<=', value: at - 180_000 },
      { field: 'attentionSweepAt', op: '<=', value: at },
      { field: 'deleteSeq', op: '>=', value: 0 },
      { field: 'notificationPendingSeq', op: '>=', value: 1 },
      { field: 'externalApprovalSweepAt', op: '<=', value: at },
      { field: 'waitSweepAt', op: '<=', value: at },
      { field: 'retryAt', op: '<=', value: at },
    ]
    const ownMission = (path: string) => path.startsWith(this.users + '/') && /^[^/]+\/[^/]+\/missions\/[^/]+$/.test(path)
    if (!this.db) return [...this.documents].filter(([path, data]) => ownMission(path) && filters.some((filter, i) =>
      (!i ? active.slice(0, 2).includes((data as F1Mission).state) : true) && compare((data as Record<string, unknown>)[filter.field], filter)))
      .map(([, data]) => structuredClone(data) as F1Mission)
    const group = this.db.collectionGroup('missions')
    const pages = await Promise.all(filters.map(({ field, op, value }, i) =>
      (i ? group : group.where('state', 'in', active.slice(0, 2))).where(field, op, value).get()))
    return [...new Map(pages.flatMap(page => page.docs).filter(doc => ownMission(doc.ref.path))
      .map(doc => [doc.ref.path, doc.data() as F1Mission])).values()]
  }

  events(uid: string, id: string, after?: number) {
    const path = this.mission(uid, id) + '/events'
    return after === undefined ? this.list<MissionEvent>(path, [], { field: 'seq', direction: 'desc', limit: 200 }).then(events => events.reverse())
      : this.list<MissionEvent>(path, [{ field: 'seq', op: '>', value: after }], { field: 'seq', direction: 'asc', limit: 200 })
  }

  milestones(uid: string, id: string, after = 0) {
    return this.list<Milestone & { seq: number }>(this.mission(uid, id) + '/milestones', [{ field: 'seq', op: '>', value: after }])
  }

  watchMissions(uid: string, next: (missions: F1Mission[]) => void, error: () => void) {
    const path = this.missions(uid)
    if (this.db) return this.db.collection(path).onSnapshot(snapshot => next(snapshot.docs.map(d => d.data() as F1Mission)), error)
    return this.memoryWatch(path, () => next(this.memoryQuery(path)))
  }

  watchMission(uid: string, id: string, next: (mission?: F1Mission) => void, error: () => void) {
    const path = this.mission(uid, id)
    if (this.db) return this.db.doc(path).onSnapshot(snapshot => next(snapshot.data() as F1Mission | undefined), error)
    return this.memoryWatch(this.missions(uid), () => next(structuredClone(this.documents.get(path)) as F1Mission | undefined))
  }

  watchMessages(uid: string, id: string, next: (messages: MissionMessage[]) => void, error: () => void) {
    const path = this.mission(uid, id) + '/messages'
    const filters = [{ field: 'role', op: '==' as const, value: 'user' }]
    const pending = (items: MissionMessage[]) => next(items.filter(message => message.deliveredAt === undefined)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)))
    if (this.db) return this.query(path, filters).onSnapshot(snapshot => pending(snapshot.docs.map(d => d.data() as MissionMessage)), error)
    return this.memoryWatch(path, () => pending(this.memoryQuery(path, filters)))
  }

  watchEvents(uid: string, id: string, after: number, next: (events: MissionEvent[]) => void, error: () => void) {
    const path = this.mission(uid, id) + '/events'
    const filters = [{ field: 'seq', op: '>' as const, value: after }]
    if (this.db) return this.query(path, filters).orderBy('seq').onSnapshot(snapshot =>
      next(snapshot.docChanges().filter(change => change.type === 'added').map(change => change.doc.data() as MissionEvent)), error)
    let cursor = after
    return this.memoryWatch(path, () => {
      const events = this.memoryQuery<MissionEvent>(path, filters).filter(event => event.seq > cursor).sort((a, b) => a.seq - b.seq)
      if (events.length) { cursor = events.at(-1)!.seq; next(events) }
    })
  }

  async policies(uid: string) {
    return (await this.list<BoundPolicy>(this.user(uid) + '/policies')).filter(policy => policy.tool && policy.argsDigest)
  }

  private memoryWatch(path: string, next: () => void) {
    const listener = (keys: Set<string>) => {
      if ([...keys].some(key => key.slice(0, key.lastIndexOf('/')) === path)) next()
    }
    this.memoryListeners.add(listener)
    queueMicrotask(() => { if (this.memoryListeners.has(listener)) next() })
    return () => { this.memoryListeners.delete(listener) }
  }
}
