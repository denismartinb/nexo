import type { EdgeItem, Milestone, MissionWait } from './v21.js'
import type { LiveLine, MissionDisplay, MissionSuggestion, MissionTemplate } from './mission-display.js'
import type { OutputThreadItem } from './outputs.js'
import type { Ficha, fichaAssumption, fichaProposal, fichaSectionUpdate } from './ficha.js'
import type { z } from 'zod'
import type { TeamManifest } from './router.js'

export * from './mission-display.js'
export * from './routine-displays.js'
export { parseOutput } from './outputs.js'
export type { OutputThreadItem } from './outputs.js'
export type { Ficha, FichaSection } from './ficha.js'

// Contrato de eventos de misión. Compartido por api, runner y web.
// Destino en el repo: packages/contracts/src/events.ts
// Regla: añadir tipos es compatible; cambiar o quitar campos exige versión nueva del contrato.

export const CONTRACT_VERSION = 1

export type MissionState =
  | 'queued' | 'running' | 'waiting_user' | 'waiting_external' | 'paused' | 'completed' | 'failed' | 'cancelled'

export type Risk = 'money' | 'send' | 'publish' | 'delete' | 'credentials' | 'personal_data'

export type PlanStatus = 'proposed' | 'running' | 'done'
export type PlanStep = { id: string; title: string; state: 'pending' | 'active' | 'done' | 'skipped' | 'waiting_user' | 'failed';
  sub?: string; order?: number; detail?: string; attentionId?: string }

export type ArtifactKind = 'document' | 'table' | 'chart' | 'web' | 'slides' | 'file'

export type Artifact = {
  id: string
  kind: ArtifactKind
  title: string
  version: number
  /** Ruta relativa para GET /v1/missions/{id}/artifacts/{aid} */
  href: string
  previewHref?: string
  publicUrl?: string
}

export type AttentionKind = 'approval' | 'decision' | 'blocker' | 'credential'

export type AttentionItem = {
  id: string
  missionId: string
  kind: AttentionKind
  stepId?: string
  /** Una frase, en segunda persona, que se entiende sin contexto. «¿Envío este correo a Ana?» */
  title: string
  credentialOrigin?: string
  credentialField?: 'otp'
  /** Solo en approval: la acción exacta que se ejecutará. */
  action?: { verb: string; target: string; summary: string; risks: Risk[] }
  /** Lo que el usuario debe poder leer antes de decidir. */
  preview?:
    | { type: 'text'; content: string; editable: boolean }
    | { type: 'image'; href: string }
    | { type: 'diff'; before: string; after: string }
    | { type: 'link'; url: string; label: string }
  options: { id: string; label: string; style: 'primary' | 'secondary' | 'danger' }[]
  state: 'open' | 'resolved' | 'expired'
  createdAt: number
  resolvedAt?: number
  resolution?: { choice: string; edit?: string; by: 'user' | 'policy' }
}

export type Usage = {
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  /** Coste estimado acumulado de la misión, en céntimos de USD. */
  costCents: number
  budgetCents: number
}

export type MissionQuality = 'rapida' | 'equilibrada' | 'maxima'

export type MissionMessage = {
  id: string
  role: 'user' | 'assistant'
  text: string
  attachments: string[]
  createdAt: number
  deliveredAt?: number
  /** P15 · «Es otra cosa»: id de la misión a la que se movió. El texto se vacía y no se entrega. */
  movedTo?: string
}

export type RunnerMission = MissionSummary & {
  userId: string
  goal: string
  attachments: string[]
  projectId?: string
  quality: MissionQuality
  model: string
  heartbeatAt: number
  launchSeq: number
  eventSeq: number
  usage: Usage
  sessionRef?: string
  plan?: PlanStep[]
  planStatus?: PlanStatus
  estimatedSeconds?: number
  ficha?: Ficha
  display?: MissionDisplay
  template?: MissionTemplate
  control?: 'pause' | 'cancel'
  controlId?: string
  checkpoint?: { id: string; object: string }
  pendingAttentionId?: string
  wait?: MissionWait
}

export type RunnerLaunch = { userId: string; missionId: string; seq: number }

export type RunnerPolicy = {
  id: string
  verb: string
  target: string
  risks: Risk[]
  createdAt: number
}

type Base = { seq: number; at: number; missionId: string; parentId?: string }

export type MissionEvent = Base & (
  | { type: 'mission.started' | 'mission.resumed' }
  | { type: 'mission.milestone'; milestone: Omit<Milestone, 'at'> }
  | { type: 'mission.waiting'; wait: Pick<MissionWait, 'id' | 'reason'> & { nextCheckAt: number } }
  | { type: 'status.changed'; phrase: string }
  | { type: 'plan.updated'; steps: PlanStep[]; status?: PlanStatus }
  | { type: 'ficha.proposed'; proposal: z.infer<typeof fichaProposal> }
  | { type: 'ficha.started' }
  | { type: 'section.updated'; section: z.infer<typeof fichaSectionUpdate> }
  | { type: 'ficha.assumption'; assumption: z.infer<typeof fichaAssumption> }
  | { type: 'mission.display'; display: MissionDisplay; template?: MissionTemplate; estimatedSeconds?: number }
  | { type: 'line.updated'; line: LiveLine }
  | { type: 'thread.item'; item: { kind: 'suggestions'; id: string; items: MissionSuggestion[] }
      | { kind: 'routine_card'; id: string; routineId: string }
      | OutputThreadItem }
  | { type: 'message.delta'; messageId: string; text: string }
  | { type: 'message.completed'; messageId: string; role: 'assistant' | 'user'; text: string; sources?: { title: string; url: string }[] }
  /** P15 · «Es otra cosa»: el mensaje del usuario se fue a otra misión (`to`) antes de que el Runner lo leyera. */
  | { type: 'message.moved'; messageId: string; to: string }
  | { type: 'tool.started'; toolUseId: string; tool: string; summary: string }
  | { type: 'tool.completed'; toolUseId: string; tool: string; ok: boolean; summary: string }
  | { type: 'browser.frame'; href: string; url: string; title: string; mode: 'agent' | 'user' }
  | { type: 'artifact.created' | 'artifact.updated'; artifact: Artifact }
  | { type: 'attention.requested'; item: AttentionItem }
  | { type: 'attention.deferred'; itemId: string }
  | { type: 'attention.resolved'; itemId: string; resolution: NonNullable<AttentionItem['resolution']> }
  | { type: 'attention.reminded'; itemId: string; afterDays: 1 | 3 }
  | { type: 'subagent.started'; subagentId: string; title: string }
  | { type: 'subagent.completed'; subagentId: string; summary: string }
  | { type: 'memory.written'; memoryId: string; text: string }
  | { type: 'usage.updated'; usage: Usage }
  | { type: 'usage.warning'; scope: 'mission' | 'daily'; costCents: number; budgetCents: number }
  | { type: 'mission.paused'; reason: 'user' | 'budget' | 'no_response' }
  | { type: 'mission.completed'; summary: string; artifactIds: string[] }
  | { type: 'mission.failed'; message: string; retryable: boolean }
  | { type: 'mission.cancelled' }
  /** P25 · Manifiesto de hilos (`team.live`): fase, modelo, esfuerzo, intento, sesión, estado y coste. */
  | { type: 'team.updated'; team: TeamManifest }
)

/** Eventos globales del stream por usuario, además de los de misión. */
export type UserStreamEvent =
  | { type: 'counters'; attentionOpen: number; running: number; routinesActive: number }
  | { type: 'mission.summary'; mission: MissionSummary }
  | { type: 'routine.fired'; routineId: string; missionId?: string; state: 'started' | 'skipped' | 'failed' }
  | { type: 'edge.flash'; id: string; expiresAt: number; item: Extract<EdgeItem, { kind: 'flash' }> }
  | { type: 'suggestion.created'; suggestionId: string; title: string }

export type MissionSummary = {
  id: string
  title: string
  state: MissionState
  statusPhrase?: string
  attentionCount: number
  origin: 'user' | 'routine'
  createdAt: number
  updatedAt: number
}

/** Estado visual de la Z, derivado en el cliente. No se envía por el servidor. */
export type OrbState = 'idle' | 'listening' | 'work' | 'wait' | 'burst'

/** Estados de la fuente del diseño Brisa. 'burst' es transitorio: lo dispara el cliente al llegar un resultado. */
export function orbStateFor(counters: { attentionOpen: number; running: number }, composing: boolean): OrbState {
  if (composing) return 'listening'
  if (counters.running > 0) return 'work'
  if (counters.attentionOpen > 0) return 'wait'
  return 'idle'
}
