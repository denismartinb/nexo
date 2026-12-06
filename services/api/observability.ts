import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes } from 'node:crypto'
import { GoogleAuth } from 'google-auth-library'
import type { Mission } from './mission.ts'

type Trace = { id: string; span: string; parent?: string; project?: string; missionId?: string; uid?: string; seq?: number }
const traces = new AsyncLocalStorage<Trace>()
type ModelUsage = (model: string, input: number, output: number) => Promise<void>
const modelUsage = new AsyncLocalStorage<ModelUsage>()
export const withModelUsage = <T>(meter: ModelUsage, run: () => T) => modelUsage.run(meter, run)
export async function observeModelUsage(model: string, input?: number, output?: number) {
  if (input !== undefined || output !== undefined)
    await modelUsage.getStore()?.(model, input ?? 0, output ?? 0)
}
const spanId = () => randomBytes(8).toString('hex')
const traceId = () => randomBytes(16).toString('hex')
const auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' })
const iso = (time: number) => new Date(time).toISOString()

export function traceHeaders(): Record<string, string> {
  const trace = traces.getStore()
  return trace ? { traceparent: `00-${trace.id}-${trace.span}-01` } : {}
}

export function runnerTraceEnv() {
  const trace = traces.getStore()
  return trace?.project && trace.missionId ? [
    { name: 'NEXO_TRACE_PROJECT', value: trace.project },
    { name: 'NEXO_TRACE_PARENT', value: traceHeaders().traceparent! },
    { name: 'NEXO_TRACE_MISSION', value: trace.missionId },
    ...(trace.uid && trace.seq !== undefined ? [
      { name: 'NEXO_TRACE_UID', value: trace.uid }, { name: 'NEXO_TRACE_SEQ', value: String(trace.seq) },
    ] : []),
  ] : []
}

export function runnerMission(mission: Mission) {
  const trace = traces.getStore()
  if (trace?.missionId === mission.id) {
    trace.uid = mission.userId
    trace.seq = mission.events.at(-1)?.id
  }
}

export function traceRequest(header: string | undefined, cloudHeader: string | undefined, next: () => void) {
  const w3c = /^00-((?!0{32})[a-f0-9]{32})-((?!0{16})[a-f0-9]{16})-[a-f0-9]{2}$/.exec(header ?? '')
  const cloud = /^((?!0{32})[a-f0-9]{32})\/([1-9]\d{0,19})(?:;o=[01])?$/.exec(cloudHeader ?? '')
  const cloudSpan = cloud && BigInt(cloud[2]) <= 0xffffffffffffffffn ? BigInt(cloud[2]).toString(16).padStart(16, '0') : undefined
  const parent = w3c?.[2] ?? cloudSpan
  traces.run({ id: w3c?.[1] ?? cloud?.[1] ?? traceId(), span: spanId(), ...(parent ? { parent } : {}) }, next)
}

export async function traceMission<T>(project: string, missionId: string, run: () => Promise<T>, publish: boolean): Promise<T> {
  const current = traces.getStore()
  const trace = { id: current?.id ?? traceId(), span: spanId(), parent: current?.parent, project, missionId }
  const start = Date.now()
  try { return await traces.run(trace, run) }
  finally {
    if (publish) {
      const name = `projects/${project}/traces/${trace.id}/spans/${trace.span}`
      await auth.request({ url: `https://cloudtrace.googleapis.com/v2/projects/${project}/traces:batchWrite`,
        method: 'POST', timeout: 1500, retry: false, data: { spans: [{ name, spanId: trace.span,
          ...(trace.parent ? { parentSpanId: trace.parent } : {}), displayName: { value: 'nexo.mission' },
          startTime: iso(start), endTime: iso(Date.now()),
          attributes: { attributeMap: { missionId: { stringValue: { value: missionId } } } },
        }] } }).catch(() => {})
    }
  }
}

type Fields = { seq: number; event: string; state?: string; durationMs?: number; retryCount?: number;
  firstResponseMs?: number; waitMs?: number; costDeltaUsd?: number }
export function missionSignals(previous: Mission | undefined, mission: Mission): Fields[] {
  const events = mission.events.slice(previous?.events.length ?? 0)
  const last = events.at(-1)
  if (!last) return []
  const signals: Fields[] = []
  const at = (time: number) => Math.max(0, time - mission.createdAt)
  if (previous?.state !== mission.state || (mission.state === 'waiting' && !!previous?.block !== !!mission.block)) {
    const state = mission.state === 'waiting' ? (mission.block ? 'paused' : 'waiting_user') : mission.state
    signals.push({ event: 'mission.state_changed', seq: last.id, state })
    if (state === 'completed' || state === 'failed') {
      const retryCount = mission.events.filter(entry => ['step.retrying', 'plan.retrying', 'mission.retried', 'runner.heartbeat_stale'].includes(entry.type)).length
      signals.push({ event: 'mission.' + state, seq: last.id, durationMs: at(last.at), retryCount })
    }
  }
  if (!previous?.firstResponseRecorded && !previous?.chat.some(item => item.role === 'assistant') && mission.firstResponseRecorded)
    signals.push({ event: 'mission.first_response', seq: last.id, firstResponseMs: at(last.at) })
  for (const entry of events) {
    if (entry.type === 'decision.resolved') {
      const decision = mission.decisions.find(item => item.stepId === entry.detail)
      if (decision?.requestedAt !== undefined) signals.push({ event: 'attention.resolved', seq: entry.id, waitMs: Math.max(0, entry.at - decision.requestedAt) })
    }
    if (entry.type === 'runner.heartbeat_stale') signals.push({ event: entry.type, seq: entry.id })
    if (entry.type === 'usage.updated' && entry.costDeltaUsd !== undefined)
      signals.push({ event: entry.type, seq: entry.id, costDeltaUsd: entry.costDeltaUsd })
  }
  return signals
}

export function logMissionSignals(project: string, previous: Mission | undefined, mission: Mission) {
  const trace = traces.getStore()
  for (const signal of missionSignals(previous, mission)) console.log(JSON.stringify({
    ...signal, missionId: mission.id, uid: mission.userId,
    ...(trace ? { 'logging.googleapis.com/trace': `projects/${project}/traces/${trace.id}`,
      'logging.googleapis.com/spanId': trace.span } : {}),
  }))
}
