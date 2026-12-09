import type { AttentionItem, MissionDisplay, MissionEvent, MissionSummary, MissionTemplate, PlanStatus, PlanStep, Usage } from '@nexo/contracts'
import type { SinceSummary } from '@nexo/contracts/v21'
import type { Mission } from '../mission-types'
import { newFicha, setAssumption, updateFicha, type Ficha } from '../../../../packages/contracts/src/ficha.ts'

export type MissionDocument = MissionSummary & {
  goal?: string
  needsDocument?: true
  browserUrl?: string
  display?: MissionDisplay
  template?: MissionTemplate
  events?: MissionEvent[]
  plan?: PlanStep[]
  planStatus?: PlanStatus
  ficha?: Ficha
  usage?: Pick<Usage, 'costCents'>
  since?: SinceSummary
}

const stateFor = (state: MissionSummary['state']): Mission['state'] => state === 'waiting_user' || state === 'waiting_external' ? 'waiting' : state
const stepState = { pending: 'queued', active: 'running', done: 'done', skipped: 'rejected', waiting_user: 'waiting', failed: 'failed' } as const

export function missionFromEvents(document: MissionDocument, summary?: MissionSummary, incoming?: Map<number, MissionEvent>, openItems: AttentionItem[] = []): Mission {
  const liveSummary = summary && summary.updatedAt >= document.updatedAt ? summary : undefined
  const base = liveSummary ?? document
  const events = new Map(document.events?.map(event => [event.seq, event]))
  for (const [seq, event] of incoming ?? []) events.set(seq, event)
  const ordered = [...events.values()].sort((a, b) => a.seq - b.seq)
  const attention = new Map(openItems.map(item => [item.id, item]))
  const attentionAt: Record<string, number> = Object.create(null)
  const chat = new Map<string, Mission['chat'][number]>()
  const outputs = new Map<string, NonNullable<Mission['outputs']>[number]>()
  const routines = new Map<string, NonNullable<Mission['routineCards']>[number]>()
  let state = stateFor(base.state)
  let statusPhrase = base.statusPhrase, costCents = document.usage?.costCents
  let plan = document.plan ?? [], result: string | undefined, error: string | undefined
  let planStatus = document.planStatus, planIndex: number | undefined, planStarted: number | undefined, planEnded: number | undefined
  let retryable: boolean | undefined
  let presentation: Mission['presentation']
  let ficha = document.ficha
  // Prueba en dev19 (9-dic): lo que hace ahora mismo («Buscando: …», «Consultando: …»), para que no parezca colgado.
  const runningTools = new Map<string, string>()
  for (const event of ordered) {
    const current = event.at > base.updatedAt || (!liveSummary && event.at === base.updatedAt)
    switch (event.type) {
      case 'mission.started': case 'mission.resumed': if (current) state = 'running'; break
      case 'mission.waiting':
        if (current) { state = 'waiting'; statusPhrase = event.wait.reason }
        break
      case 'mission.paused': if (current) state = 'paused'; break
      case 'mission.cancelled':
        if (current) state = 'cancelled'
        attention.clear()
        break
      case 'mission.completed':
        if (current) state = 'completed'
        planEnded = event.at
        result = event.summary
        break
      case 'mission.failed':
        if (current || state === 'failed') {
          if (current) state = 'failed'
          error = event.message
          retryable = event.retryable
        }
        break
      case 'status.changed': if (current || !statusPhrase) statusPhrase = event.phrase; break
      case 'tool.started': if (event.summary) runningTools.set(event.toolUseId, event.summary); break
      case 'tool.completed': runningTools.delete(event.toolUseId); break
      case 'usage.updated': if (event.at >= document.updatedAt || !document.usage) costCents = event.usage.costCents; break
      case 'plan.updated':
        if (event.status) planIndex ??= chat.size
        if (event.status === 'running') planStarted ??= event.at
        if (event.at >= document.updatedAt || !document.plan) {
          plan = event.steps
          planStatus = event.status ?? planStatus
        }
        break
      case 'mission.display':
        presentation = { ...presentation, display: event.display, template: event.template, index: chat.size }
        break
      case 'ficha.proposed':
        if (!document.ficha || event.at >= document.updatedAt) ficha = newFicha(event.proposal)
        break
      case 'ficha.started':
        if (ficha) ficha = { ...ficha, status: 'running' }
        break
      case 'ficha.assumption':
        if (ficha && (!document.ficha || event.at >= document.updatedAt)) ficha = setAssumption(ficha, event.assumption)
        break
      case 'section.updated':
        if (ficha && (!document.ficha || event.at >= document.updatedAt)) ficha = updateFicha(ficha, event.section)
        break
      case 'line.updated':
        if (presentation?.display === 'line') {
          const last = presentation.line
          const run = !last || last.done && !event.line.done
          presentation.line = { ...event.line, index: run ? chat.size : last.index,
            startedAt: run ? event.at : last.startedAt, updatedAt: event.at }
        }
        break
      case 'thread.item':
        if (event.item.kind === 'output') {
          outputs.set(event.item.id, { item: event.item, index: outputs.get(event.item.id)?.index ?? chat.size })
        } else if (event.item.kind === 'routine_card') {
          if (!routines.has(event.item.routineId)) routines.set(event.item.routineId, { routineId: event.item.routineId, index: chat.size })
        } else if (presentation) presentation.suggestions = event.item.items
        break
      case 'attention.requested':
        if (current) state = 'waiting'
        attentionAt[event.item.id] = chat.size
        if (!attention.has(event.item.id)) attention.set(event.item.id, event.item)
        break
      case 'attention.deferred': attention.delete(event.itemId); break
      case 'attention.resolved': {
        const credential = attention.get(event.itemId)?.kind === 'credential'
        attention.delete(event.itemId)
        if (credential) {
          const choice = event.resolution.choice
          chat.set('attention:' + event.itemId, { role: 'assistant', text: choice === 'skip' ? 'No se enviará la credencial.'
            : choice === 'submitted-unsaved' ? 'Recibí tu autorización, pero no pude guardar la credencial en el llavero.' : 'Recibí tu autorización para usar la credencial.' })
        } else if (['approve', 'approve_all', 'reject'].includes(event.resolution.choice)) {
          chat.set('attention:' + event.itemId, { role: 'assistant', text: event.resolution.choice !== 'reject'
            ? 'Autorizado. Sigo con ello.' : 'De acuerdo. Ese paso no se hará.' })
        }
        break
      }
      case 'message.delta':
        chat.set(event.messageId, { role: 'assistant', text: (chat.get(event.messageId)?.text ?? '') + event.text })
        break
      case 'message.completed':
        if (presentation && event.role === 'user') delete presentation.suggestions
        chat.set(event.messageId, { role: event.role, text: event.text })
        break
      case 'message.moved': chat.delete(event.messageId); break
    }
  }
  const items = state === 'waiting' || state === 'running' ? [...attention.values()].filter(item => item.state === 'open') : []
  return {
    id: base.id, goal: document.goal ?? base.title, state, createdAt: base.createdAt, runner: true, routineRun: base.origin === 'routine',
    browserUrl: document.browserUrl,
    presentation: presentation ?? (document.display && { display: document.display, template: document.template, index: 1 }),
    outputs: [...outputs.values()],
    routineCards: [...routines.values()],
    ficha,
    threadPlan: plan.length && (presentation?.display ?? document.display) === 'plan'
      ? { steps: plan, status: state === 'completed' ? 'done' : planStatus ?? 'running', index: planIndex ?? 1,
          durationMs: planStarted !== undefined && planEnded !== undefined ? planEnded - planStarted : undefined } : undefined,
    f1: { attention: items, attentionAt, attentionCount: state === 'waiting' ? Math.max(base.attentionCount, items.length) : 0,
      statusPhrase, ...(state === 'running' && runningTools.size ? { doing: [...runningTools.values()].at(-1) } : {}), costCents, error, retryable, needsDocument: document.needsDocument && ['waiting', 'completed'].includes(state) },
    plan: plan.length ? [{ version: 1, reason: statusPhrase ?? '', nodes: plan.map(step => ({ id: step.id, title: step.title, instruction: '', dependsOn: [], risks: [] })) }] : [],
    steps: Object.fromEntries(plan.map(step => [step.id, { state: stepState[step.state] }])),
    chat: [...chat.values()], decisions: [], result, events: ordered,
  }
}
