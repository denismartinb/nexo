import type { Firestore } from '@google-cloud/firestore'
import type { Artifact, AttentionItem, MissionEvent, MissionState, Usage } from '../../packages/contracts/src/events.ts'
import { missionEventDocumentId } from '../../packages/contracts/src/mission-events.ts'
import { missionEvent, type EventPayload } from './events.ts'

export type Control = 'pause' | 'cancel'
export type MissionMessage = { id: string; text: string; createdAt: number; deliveredAt?: number }
export type Checkpoint = { id: string; object: string }
export type MissionRecord = {
  goal: string; state: MissionState; eventSeq?: number; launchSeq?: number; usage?: Usage; checkpoint?: Checkpoint
  pendingAttentionId?: string | null; control?: Control | null; controlId?: string; handledControlId?: string; heartbeatAt?: number
}
export type ToolResult = { text: string; error?: boolean }
export type Claim = { state: 'new' | 'pending' } | { state: 'done'; result: ToolResult }

type ArtifactRecord = Artifact & { gcsPath: string }
type StoredAttention = AttentionItem & { budgetScope?: 'mission' | 'daily' }
type DailyUsage = { costCents: number; extraCents: number }
const usageDay = (at: number) => new Date(at).toISOString().slice(0, 10)

export interface RunnerStore {
  mission(): Promise<MissionRecord>
  patch(fields: Partial<MissionRecord>): Promise<void>
  emit(payload: EventPayload, fields?: Partial<MissionRecord>): Promise<MissionEvent>
  messages(): Promise<MissionMessage[]>
  watchMessages(handle: (messages: MissionMessage[]) => void, error: (error: Error) => void): () => void
  watchMission(handle: (mission: MissionRecord) => void, error: (error: Error) => void): () => void
  deliver(id: string): Promise<void>
  attention(id: string): Promise<AttentionItem | undefined>
  setAttention(item: AttentionItem): Promise<void>
  openAttention(item: StoredAttention): Promise<void>
  claim(id: string): Promise<Claim>
  complete(id: string, result: ToolResult): Promise<void>
  artifact(value: ArtifactRecord): Promise<void>
  artifacts(): Promise<string[]>
  dailyUsage(at: number): Promise<DailyUsage>
}

export class MemoryRunnerStore implements RunnerStore {
  readonly events: MissionEvent[] = []
  readonly inbox = new Map<string, MissionMessage>()
  readonly decisions = new Map<string, AttentionItem>()
  readonly deliveries = new Map<string, ArtifactRecord>()
  private readonly claims = new Map<string, Claim>()
  private readonly daily = new Map<string, DailyUsage>()
  private readonly onMessage = new Set<(messages: MissionMessage[]) => void>()
  private readonly onMission = new Set<(mission: MissionRecord) => void>()
  private record: MissionRecord

  constructor(privateId: string, record: MissionRecord) {
    this.id = privateId
    this.record = structuredClone(record)
  }
  private readonly id: string

  async mission() { return structuredClone(this.record) }
  async patch(fields: Partial<MissionRecord>) {
    Object.assign(this.record, structuredClone(fields))
    const value = await this.mission()
    for (const handle of this.onMission) handle(value)
  }
  async emit(payload: EventPayload, fields?: Partial<MissionRecord>) {
    const event = missionEvent(this.id, (this.record.eventSeq ?? 0) + 1, payload)
    this.events.push(event)
    if (payload.type === 'usage.updated') {
      const daily = this.daily.get(usageDay(event.at)) ?? { costCents: 0, extraCents: 0 }
      this.daily.set(usageDay(event.at), { ...daily, costCents: daily.costCents +
        Math.max(0, payload.usage.costCents - (this.record.usage?.costCents ?? 0)) })
    }
    await this.patch({ ...fields, eventSeq: event.seq })
    return event
  }
  async messages() {
    return [...this.inbox.values()].filter(item => !item.deliveredAt).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  }
  async addMessage(message: MissionMessage) {
    this.inbox.set(message.id, message)
    const rows = await this.messages()
    for (const handle of this.onMessage) handle(rows)
  }
  watchMessages(handle: (messages: MissionMessage[]) => void) {
    this.onMessage.add(handle)
    void this.messages().then(handle)
    return () => { this.onMessage.delete(handle) }
  }
  watchMission(handle: (mission: MissionRecord) => void) {
    this.onMission.add(handle)
    void this.mission().then(handle)
    return () => { this.onMission.delete(handle) }
  }
  async deliver(id: string) {
    const message = this.inbox.get(id)
    if (message) message.deliveredAt = Date.now()
  }
  async attention(id: string) { return structuredClone(this.decisions.get(id)) }
  async setAttention(item: AttentionItem) { this.decisions.set(item.id, structuredClone(item)) }
  async openAttention(item: StoredAttention) {
    await this.setAttention(item)
    await this.emit({ type: 'attention.requested', item }, { state: 'waiting_user', pendingAttentionId: item.id })
  }
  async claim(id: string): Promise<Claim> {
    const existing = this.claims.get(id)
    if (existing) return existing
    this.claims.set(id, { state: 'pending' })
    return { state: 'new' }
  }
  async complete(id: string, result: ToolResult) { this.claims.set(id, { state: 'done', result }) }
  async artifact(value: ArtifactRecord) { this.deliveries.set(value.id, value) }
  async artifacts() { return [...this.deliveries.keys()] }
  async dailyUsage(at: number) { return this.daily.get(usageDay(at)) ?? { costCents: 0, extraCents: 0 } }
}

export class FirestoreRunnerStore implements RunnerStore {
  private readonly ref
  private readonly user
  private readonly db: Firestore
  private readonly id: string
  private readonly launchSeq: number | undefined

  constructor(db: Firestore, uid: string, id: string, usersCollection = 'users', launchSeq?: number) {
    this.db = db
    this.id = id
    this.user = db.collection(usersCollection).doc(uid)
    this.ref = this.user.collection('missions').doc(id)
    this.launchSeq = launchSeq
  }

  private decode(row: FirebaseFirestore.DocumentData) {
    const ref = typeof row.sessionRef === 'string' ? row.sessionRef : ''
    const index = ref.indexOf(':')
    return { ...row, ...(index >= 0 ? { checkpoint: { id: ref.slice(0, index), object: ref.slice(index + 1) } } : {}) } as MissionRecord
  }
  private valid(row: FirebaseFirestore.DocumentSnapshot) {
    if (!row.exists || (this.launchSeq !== undefined && row.get('launchSeq') !== this.launchSeq)) throw new Error('Ejecución no vigente.')
  }
  private encode({ checkpoint, ...fields }: Partial<MissionRecord>) {
    return { ...fields, ...(checkpoint ? { sessionRef: checkpoint.id + ':' + checkpoint.object } : {}) }
  }
  async mission() {
    const row = await this.ref.get()
    this.valid(row)
    return this.decode(row.data()!)
  }
  async patch(fields: Partial<MissionRecord>) {
    await this.db.runTransaction(async tx => {
      this.valid(await tx.get(this.ref))
      tx.update(this.ref, { ...this.encode(fields), updatedAt: Date.now() })
    })
  }
  async emit(payload: EventPayload, fields?: Partial<MissionRecord>) {
    return this.db.runTransaction(async tx => {
      const row = await tx.get(this.ref)
      this.valid(row)
      const state = row.get('state')
      if (fields?.state && (state === 'paused' || state === 'cancelled') && state !== fields.state) throw new Error('Ejecución no vigente.')
      const event = missionEvent(this.id, (row.get('eventSeq') ?? 0) + 1, payload)
      if (payload.type === 'usage.updated') {
        const dailyRef = this.user.collection('usageDays').doc(usageDay(event.at))
        const daily = (await tx.get(dailyRef)).data()
        tx.set(dailyRef, { costCents: (daily?.costCents ?? 0) +
          Math.max(0, payload.usage.costCents - (row.get('usage')?.costCents ?? 0)), extraCents: daily?.extraCents ?? 0 }, { merge: true })
      }
      tx.create(this.ref.collection('events').doc(missionEventDocumentId(event.seq)), event)
      tx.update(this.ref, { ...this.encode(fields ?? {}), eventSeq: event.seq, updatedAt: event.at,
        ...(payload.type === 'status.changed' ? { statusPhrase: payload.phrase } : {}),
        ...(payload.type === 'plan.updated' ? { plan: payload.steps } : {}),
      })
      return event
    })
  }
  private pendingMessages() {
    return this.ref.collection('messages').where('role', '==', 'user')
  }
  private pending(docs: FirebaseFirestore.QueryDocumentSnapshot[]) {
    return docs.flatMap(doc => {
      const row = doc.data()
      return typeof row.text === 'string' && !row.deliveredAt
        ? [{ id: doc.id, text: row.text, createdAt: Number(row.createdAt) || 0 }]
        : []
    }).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  }
  async messages() { return this.pending((await this.pendingMessages().get()).docs) }
  watchMessages(handle: (rows: MissionMessage[]) => void, error: (error: Error) => void) {
    return this.pendingMessages().onSnapshot(snapshot => handle(this.pending(snapshot.docs)), error)
  }
  watchMission(handle: (row: MissionRecord) => void, error: (error: Error) => void) {
    return this.ref.onSnapshot(snapshot => {
      const data = snapshot.data()
      if (data) handle(this.decode(data))
    }, error)
  }
  async deliver(id: string) { await this.ref.collection('messages').doc(id).update({ deliveredAt: Date.now() }) }
  async attention(id: string) { return (await this.ref.collection('attention').doc(id).get()).data() as AttentionItem | undefined }
  async setAttention(item: AttentionItem) { await this.ref.collection('attention').doc(item.id).create(item) }
  async openAttention(item: StoredAttention) {
    await this.db.runTransaction(async tx => {
      const row = await tx.get(this.ref)
      this.valid(row)
      if (!['queued', 'running'].includes(row.get('state')) && !(item.budgetScope && row.get('state') === 'paused')) throw new Error('Ejecución no vigente.')
      const event = missionEvent(this.id, (row.get('eventSeq') ?? 0) + 1, { type: 'attention.requested', item })
      tx.create(this.ref.collection('attention').doc(item.id), item)
      tx.create(this.user.collection('attention').doc(item.id), { missionId: this.id })
      tx.create(this.ref.collection('events').doc(missionEventDocumentId(event.seq)), event)
      tx.update(this.ref, { state: 'waiting_user', pendingAttentionId: item.id, updatedAt: event.at, eventSeq: event.seq,
        attentionCount: (row.get('attentionCount') ?? 0) + 1,
        attentionSweepAt: Math.min(row.get('attentionSweepAt') ?? Infinity, event.at + 86_400_000),
      })
    })
  }
  async claim(id: string): Promise<Claim> {
    const ref = this.ref.collection('toolUses').doc(id)
    return this.db.runTransaction(async tx => {
      const existing = (await tx.get(ref)).data()
      if (existing) return existing as Claim
      tx.create(ref, { state: 'pending', at: Date.now() })
      return { state: 'new' }
    })
  }
  async complete(id: string, result: ToolResult) {
    await this.ref.collection('toolUses').doc(id).update({ state: 'done', result, finishedAt: Date.now() })
  }
  async artifact(value: ArtifactRecord) {
    await this.ref.collection('artifacts').doc(value.id).set({ ...value, createdAt: Date.now() })
  }
  async artifacts() { return (await this.ref.collection('artifacts').select().get()).docs.map(doc => doc.id) }
  async dailyUsage(at: number) {
    return (await this.user.collection('usageDays').doc(usageDay(at)).get()).data() as DailyUsage | undefined ??
      { costCents: 0, extraCents: 0 }
  }
}
