import type { TeamManifest } from '../../packages/contracts/src/router.ts'
import type { Artifact, AttentionItem, Ficha, MissionDisplay, MissionEvent, MissionState, MissionTemplate, PlanStatus, PlanStep, Usage } from '../../packages/contracts/src/events.ts'
import type { MissionWait } from '../../packages/contracts/src/v21.ts'
import { missionEvent, type EventPayload } from './events.ts'
import type { Tokens } from './budget.ts'

export type Control = 'pause' | 'cancel'
export type MissionMessage = { id: string; text: string; createdAt: number; deliveredAt?: number }
export type Checkpoint = { id: string; object: string }
export type MissionRecord = {
  /** «routine»: ejecución de una rutina. No puede crear rutinas (la API lo rechaza y el agente ni ve la herramienta). */
  origin?: 'user' | 'routine'
  /** P25: manifiesto de hilos, si la misión ya empezó con equipo. */
  team?: TeamManifest
  context?: string;
  result?: string;
  attachments?: string[];
  deliveries?: Pick<Artifact, 'kind' | 'title'>[];
  browserUrl?: string;
  display?: MissionDisplay
  template?: MissionTemplate
  estimatedSeconds?: number
  plan?: PlanStep[]
  planStatus?: PlanStatus
  ficha?: Ficha
  wait?: MissionWait
  goal: string; state: MissionState; eventSeq?: number; launchSeq?: number; usage?: Usage; checkpoint?: Checkpoint
  pendingAttentionId?: string | null; control?: Control | null; controlId?: string; handledControlId?: string; heartbeatAt?: number
}
export type ToolResult = { text: string; error?: boolean; waiting?: true }
export type Claim = { state: 'new' | 'pending' } | { state: 'done'; result: ToolResult }

type ArtifactRecord = Artifact & { gcsPath: string }
type StoredAttention = AttentionItem & { budgetScope?: 'mission' | 'daily' }
type DailyUsage = { costCents: number; extraCents: number }
const usageDay = (at: number) => new Date(at).toISOString().slice(0, 10)

export interface RunnerStore {
  interrupted?(): Promise<void>
  mission(): Promise<MissionRecord>
  patch(fields: Partial<MissionRecord>): Promise<void>
  emit(payload: EventPayload, fields?: Partial<MissionRecord>): Promise<MissionEvent>
  suspend(wait: Extract<EventPayload, { type: 'mission.waiting' }>['wait'], checkpoint: Checkpoint | undefined, delivered: string[]): Promise<void>
  messages(): Promise<MissionMessage[]>
  watchMessages(handle: (messages: MissionMessage[]) => void, error: (error: Error) => void): () => void
  watchMission(handle: (mission: MissionRecord) => void, error: (error: Error) => void): () => void
  deliver(id: string): Promise<void>
  attention(id: string): Promise<AttentionItem | undefined>
  openAttention(item: StoredAttention): Promise<void>
  claim(id: string): Promise<Claim>
  complete(id: string, result: ToolResult): Promise<void>
  artifact(value: ArtifactRecord): Promise<void>
  artifacts(): Promise<string[]>
  dailyUsage(at: number): Promise<DailyUsage>
  allowed?(): Promise<boolean>
  recordTurn?(usage: Tokens): Promise<boolean>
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

  async mission() {
    return structuredClone({ ...this.record, deliveries: this.deliveries.size
      ? [...this.deliveries.values()].map(({ kind, title }) => ({ kind, title })) : this.record.deliveries })
  }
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
  async suspend(wait: Extract<EventPayload, { type: 'mission.waiting' }>['wait'], checkpoint: Checkpoint | undefined, delivered: string[]) {
    for (const id of delivered) await this.deliver(id)
    await this.emit({ type: 'mission.waiting', wait }, { state: 'waiting_external', checkpoint })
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
