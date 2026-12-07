import { z } from 'zod'
import { missingDocumentQuestion } from './mission-intent.ts'
import type { Canvas } from './canvas.ts'
import type { BinaryOutputReference, OutputReference } from './outputs.ts'
import type { ProjectChecks } from './browser.ts'
import { routineInput } from './routine-schedule.ts'
import type { DesignRevision } from './design.ts'
import type { Presentation } from './presentation.ts'

export const risks = ['cost', 'publication', 'personal_data', 'irreversible'] as const
export const capability = z.enum(['research', 'draft', 'review', 'expand', 'authorize', 'browser', 'workspace', 'project-preview', 'project-release', 'routine.create', 'image', 'connector'])
const connectorCallSchema = z.object({
  name: z.string().min(1).max(128),
  input: z.record(z.string(), z.unknown()),
}).strict()
export type ConnectorCall = z.infer<typeof connectorCallSchema>
export const stepIdPattern = '[a-z][a-z0-9-]{0,63}'
const id = z.string().regex(new RegExp('^' + stepIdPattern + '$'))
export const nodeSchema = z.object({
  id,
  title: z.string().trim().min(1).max(120),
  instruction: z.string().trim().min(1).max(650),
  tool: capability,
  dependsOn: z.array(id).max(12),
  risks: z.array(z.enum(risks)).max(4),
  routine: routineInput.optional(),
  url: z.string().trim().url().max(800).optional(),
  connector: connectorCallSchema.optional(),
}).strict()
export const planSchema = z.array(nodeSchema).min(1).max(12)
export type Node = z.infer<typeof nodeSchema>
export type State = 'queued' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled'
export type Step = { state: 'queued' | 'waiting' | 'done' | 'rejected' | 'failed'; output?: string; outputRef?: OutputReference; error?: string; retries?: number }
export type Decision = { id: string; stepId: string; version: number; choice?: 'approve' | 'reject'; requestedAt?: number; expiresAt: number; projectSha256?: string; chatIndex?: number; proof?: { actor: string; mac: string }; consumedAt?: number;
  connectorApproval?: { action: { verb: string; target: string; summary: string }; preview: { type: 'text'; content: string; editable: false } } }
export type Event = { id: number; type: string; at: number; detail?: string; approvedBy?: string; costDeltaUsd?: number }
export type Chat = { role: 'user' | 'assistant'; text: string; outputRef?: OutputReference }
export type Block = { kind: 'quota' | 'access' | 'recovery' | 'inactivity'; message: string; stepId?: string }
export type Activity = {
  phase: 'planning' | 'steps' | 'verifying'; startedAt: number; heartbeatAt: number;
  stepIds: string[]; previews?: Record<string, string>;
}
export type MissionImage = BinaryOutputReference & { alt: string }
export type Mission = {
  userId: string
  id: string; goal: string; requestHash: string; recipe?: string; state: State; createdAt: number; nextRunAt: number | null;
  model?: string;
  routineRequest?: true;
  routineRun?: true;
  routineContext?: string;
  execution?: { provider: 'gemini' } | { provider: 'claude'; fallbackCents?: number };
  browserUrl?: string;
  threadId?: string;
  routineId?: string;
  firstResponseRecorded?: boolean;
  project?: 'web';
  attachments?: import('./mission-inputs.ts').MissionInputs;
  needsDocument?: true;
  documentReply?: { key: string; input: string };
  notificationEmail?: string;
  design?: true;
  preferences?: string;
  designs?: DesignRevision[];
  images?: MissionImage[];
  video?: BinaryOutputReference;
  deck?: Presentation & { pdf: BinaryOutputReference; pptx: BinaryOutputReference };
  webSearched?: boolean;
  projectBuild?: { digest: string; at: number };
  projectDraft?: string;
  projectRepair?: string;
  projectTestFailures?: import('./workspace.ts').TestFailure[];
  projectRepairState?: { attempts: number; startedAt: number; hashes: string[]; repeated: boolean; failure: 'build' | 'preview'; lastStrategy?: 'patch' | 'rewrite' | 'replan' };
  projectPreview?: { digest: string; sha256: string; checks: ProjectChecks; passed: number; at: number };
  projectRelease?: { active: number; generation: string; revisions: { version: number; sha256: string; digest: string; checks: ProjectChecks }[] };
  canvas?: Canvas;
  block?: Block;
  activity?: Activity;
  retrying?: { attempt: number; at: number; message: string; stepId?: string };
  recoveries?: number;
  verifiedVersion?: number;
  result?: string;
  lease?: { id: string; until: number }; attempts: number; plan: { version: number; reason: string; nodes: Node[] }[];
  steps: Record<string, Step>; decisions: Decision[]; chat: Chat[]; events: Event[];
}

export class Problem extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
export class OutputLimit extends Problem {
  constructor() { super(422, 'La salida no terminó. Se regenerará de forma más concisa.') }
}

export function checkedPlan(value: unknown): Node[] {
  const nodes = planSchema.parse(value)
  const links = new Map(nodes.map(node => [node.id, node.dependsOn]))
  if (links.size !== nodes.length) throw new Error('Identificadores de paso duplicados')
  const visited = new Set<string>()
  function visit(key: string, path: Set<string>) {
    if (visited.has(key)) return
    if (path.has(key) || !links.has(key)) throw new Error('Dependencias cíclicas o inexistentes')
    for (const dep of links.get(key)!) visit(dep, new Set([...path, key]))
    visited.add(key)
  }
  for (const node of nodes) {
    if (node.tool === 'authorize' && !node.risks.length) throw new Error('Autorización sin riesgo')
    if ((node.tool === 'routine.create') !== !!node.routine) throw new Error('Parámetros de rutina no válidos')
    visit(node.id, new Set())
  }
  if (nodes.filter(node => node.tool === 'expand').length > 1) throw new Error('Solo se permite un paso de replanteo')
  return nodes
}

export function event(mission: Mission, type: string, detail?: string, approvedBy?: string) {
  mission.events.push({ id: mission.events.length + 1, at: Date.now(), type,
    ...(detail ? { detail } : {}), ...(approvedBy ? { approvedBy } : {}) })
}

export function latest(m: Mission) { return m.plan.at(-1) }
export function finalOutput(m: Mission) {
  return latest(m)?.nodes.filter(node => !['authorize', 'expand'].includes(node.tool) &&
    m.steps[node.id].state === 'done' && m.steps[node.id].output &&
    !latest(m)!.nodes.some(other => !['authorize', 'expand'].includes(other.tool) && other.dependsOn.includes(node.id)))
    .map(node => m.steps[node.id].output!).join('\n\n')
}
export function terminal(m: Mission) { return ['completed', 'failed', 'cancelled'].includes(m.state) }
export function dependencies(m: Mission, node: Node) {
  if (!node.dependsOn.every(dep => m.steps[dep].state === 'done')) return false
  return !blockedPersonalRead(m, node)
}
function blockedPersonalRead(m: Mission, node: Node) {
  return personalReadGates(m, node).some(gate => m.steps[gate.id].state !== 'done')
}
function personalReadGates(m: Mission, node: Node) {
  if (!['connector', 'browser', 'research'].includes(node.tool) || node.risks.includes('personal_data')) return []
  return latest(m)?.nodes.filter(gate => gate.id !== node.id && gate.risks.includes('personal_data')) ?? []
}
export function needsDecision(node: Node) { return node.tool === 'routine.create' || node.risks.length > 0 }
export function summary(m: Mission) {
  const { lease: _lease, attempts: _attempts, nextRunAt: _next, requestHash: _hash, canvas: _canvas, recoveries: _recoveries,
    projectDraft: _draft, projectRepair: _repair, projectRepairState: _repairState, projectTestFailures: _testFailures,
    attachments, documentReply: _documentReply, notificationEmail: _notificationEmail, routineContext: _routineContext, preferences: _preferences, decisions, images, video, deck, ...visible } = m
  const needsDocument = awaitingDocument(m)
  return { ...visible, ...(needsDocument ? { state: 'waiting' as const, needsDocument: true as const, result: undefined } : {}),
    plan: m.plan.map(plan => ({ ...plan, nodes: plan.nodes.filter(node => !node.id.startsWith('correction-')).map(({ connector: _connector, ...node }) => node) })),
    decisions: decisions.map(({ proof: _proof, consumedAt: _consumedAt, ...decision }) => decision),
    ...(images?.length ? { images: images.map(({ sha256, mimeType, bytes, alt }) => ({ sha256, mimeType, bytes, alt })) } : {}),
    ...(video && m.state === 'completed' ? { video: { sha256: video.sha256 } } : {}),
    ...(deck && m.state === 'completed' ? { deck: { title: deck.title, slides: deck.slides,
      pdf: `/v1/missions/${m.id}/presentation/pdf/${deck.pdf.sha256}`,
      pptx: `/v1/missions/${m.id}/presentation/pptx/${deck.pptx.sha256}` } } : {}),
    ...(attachments ? { attachments: attachments.map(({ name }) => ({ name })) } : {}) }
}

export function awaitingDocument(m: Mission) {
  return !!m.needsDocument && m.state === 'waiting' ||
    m.state === 'completed' && !m.plan.length && !m.attachments?.length &&
    m.result === missingDocumentQuestion(m.goal) && m.result !== undefined
}

export function settle(m: Mission, now: number) {
  if (m.block) { m.state = 'waiting'; m.nextRunAt = null; return }
  const plan = latest(m)!
  let changed: boolean
  do {
    changed = false
    for (const node of plan.nodes) {
      if (m.steps[node.id].state === 'queued' && (node.dependsOn.some(dep => ['failed', 'rejected'].includes(m.steps[dep].state)) ||
          personalReadGates(m, node).some(gate => ['failed', 'rejected'].includes(m.steps[gate.id].state)))) {
        m.steps[node.id] = { state: 'failed', output: 'Dependencia no completada.' }
        changed = true
      }
    }
  } while (changed)
  if (plan.nodes.some(node => m.steps[node.id].state === 'queued' && dependencies(m, node))) {
    m.state = 'running'
    m.nextRunAt = now
  } else if (m.decisions.some(decision => !decision.choice)) {
    m.state = 'waiting'
    m.nextRunAt = Math.min(...m.decisions.filter(d => !d.choice).map(d => d.expiresAt))
  } else if (plan.nodes.every(node => m.steps[node.id].state === 'done') && m.verifiedVersion !== plan.version) {
    m.state = 'running'
    m.nextRunAt = now
  } else {
    m.state = Object.values(m.steps).every(step => step.state === 'done') ? 'completed' : 'failed'
    m.nextRunAt = null
    const result = finalOutput(m)
    if (result && m.state === 'completed') m.result = result
    if (result) m.chat.push({ role: 'assistant', text: result })
    event(m, 'mission.' + m.state)
  }
}
