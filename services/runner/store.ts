import type { Firestore } from '@google-cloud/firestore'
import type { Artifact, AttentionItem, MissionEvent, MissionState, Usage } from '../../packages/contracts/src/events.ts'
import { missionEvent, type EventPayload } from './events.ts'

export type Control = 'pause' | 'cancel'
export type MissionMessage = { id: string; text: string; createdAt: number; deliveredAt?: number }
export type Checkpoint = { id: string; object: string }
export type MissionRecord = {
  goal: string; state: MissionState; seq?: number; usage?: Usage; checkpoint?: Checkpoint
  pendingAttentionId?: string; control?: Control; controlId?: string; handledControlId?: string; heartbeatAt?: number
}
export type ToolResult = { text: string; error?: boolean }
export type Claim = { state: 'new' | 'pending' } | { state: 'done'; result: ToolResult }

type ArtifactRecord = Artifact & { gcsPath: string }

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
  claim(id: string): Promise<Claim>
  complete(id: string, result: ToolResult): Promise<void>
  artifact(value: ArtifactRecord): Promise<void>
  artifacts(): Promise<string[]>
}

export class MemoryRunnerStore implements RunnerStore {
  readonly events: MissionEvent[] = []
  readonly inbox = new Map<string, MissionMessage>()
  readonly decisions = new Map<string, AttentionItem>()
  readonly deliveries = new Map<string, ArtifactRecord>()
  private readonly claims = new Map<string, Claim>()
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
    const event = missionEvent(this.id, (this.record.seq ?? 0) + 1, payload)
    this.events.push(event)
    await this.patch({ ...fields, seq: event.seq })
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
  async claim(id: string): Promise<Claim> {
    const existing = this.claims.get(id)
    if (existing) return existing
    this.claims.set(id, { state: 'pending' })
    return { state: 'new' }
  }
  async complete(id: string, result: ToolResult) { this.claims.set(id, { state: 'done', result }) }
  async artifact(value: ArtifactRecord) { this.deliveries.set(value.id, value) }
  async artifacts() { return [...this.deliveries.keys()] }
}

export class FirestoreRunnerStore implements RunnerStore {
  private readonly ref
  private readonly db: Firestore
  private readonly id: string

  constructor(db: Firestore, uid: string, id: string, usersCollection = 'users') {
    this.db = db
    this.id = id
    this.ref = db.collection(usersCollection).doc(uid).collection('missions').doc(id)
  }

  async mission() {
    const row = (await this.ref.get()).data()
    if (!row || typeof row.goal !== 'string') throw new Error('Misión no disponible.')
    return row as MissionRecord
  }
  async patch(fields: Partial<MissionRecord>) { await this.ref.update({ ...fields, updatedAt: Date.now() }) }
  async emit(payload: EventPayload, fields?: Partial<MissionRecord>) {
    return this.db.runTransaction(async tx => {
      const row = await tx.get(this.ref)
      if (!row.exists) throw new Error('Misión no disponible.')
      const event = missionEvent(this.id, (row.get('seq') ?? 0) + 1, payload)
      tx.create(this.ref.collection('events').doc(String(event.seq)), event)
      tx.update(this.ref, { ...fields, seq: event.seq, updatedAt: event.at })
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
      if (data) handle(data as MissionRecord)
    }, error)
  }
  async deliver(id: string) { await this.ref.collection('messages').doc(id).update({ deliveredAt: Date.now() }) }
  async attention(id: string) { return (await this.ref.collection('attention').doc(id).get()).data() as AttentionItem | undefined }
  async setAttention(item: AttentionItem) { await this.ref.collection('attention').doc(item.id).create(item) }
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
}
