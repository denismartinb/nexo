import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { AttentionItem, RunnerLaunch } from '../../packages/contracts/src/events.ts'
import type { Tokens } from './budget.ts'
import { missionEvent, type EventPayload } from './events.ts'
import type { Claim, MissionMessage, MissionRecord, RunnerStore, ToolResult } from './store.ts'

type Snapshot = { mission: MissionRecord & { sessionRef?: string }; context?: string; messages: MissionMessage[]; attention: AttentionItem[]; artifactIds: string[] }

class RunnerHttpError extends Error {
  readonly status: number
  constructor(status: number) {
    super('El servicio interno rechazó la solicitud (' + status + ').')
    this.status = status
  }
}

export class RunnerHttp {
  readonly base: URL
  readonly launch: RunnerLaunch
  private readonly token: string
  constructor(base: URL, launch: RunnerLaunch, token: string) {
    if (!(base.protocol === 'https:' || (base.protocol === 'http:' && base.hostname === '127.0.0.1')) || base.username || base.password || base.search || base.hash ||
      !Number.isSafeInteger(launch.seq) || launch.seq < 1 || !/^[a-f0-9]{64}$/.test(token)) throw new Error('Protocolo del agente no válido.')
    this.base = base
    this.launch = launch
    this.token = token
  }
  async post(path: string, payload?: unknown, signal?: AbortSignal) {
    return this.request(path, JSON.stringify(payload ?? this.launch), 'application/json', signal)
  }
  async command<T>(path: string, payload?: unknown): Promise<T> {
    return (await this.post('/internal/runner/' + path, payload === undefined ? undefined : { launch: this.launch, payload })).json() as Promise<T>
  }
  async browser(request: { revision?: number; action?: Record<string, unknown> }, signal: AbortSignal) {
    let payload = request
    let actionSkipped = false
    for (const pause of [0, 1_000, 2_000]) {
      if (pause) await delay(pause, undefined, { signal })
      try {
        const response = await this.post('/internal/runner/browser', { launch: this.launch, payload },
          AbortSignal.any([signal, AbortSignal.timeout(105_000)]))
        const result = await response.json() as { state?: string; phase?: string } & Record<string, unknown>
        if (result.phase !== 'preparing') return { ...result, ...(actionSkipped ? { actionConfirmation: 'unknown' } : {}) }
        payload = request.action ? {} : payload
        actionSkipped ||= !!request.action
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof RunnerHttpError && ![409, 425, 500, 502, 503, 504].includes(error.status)) throw error
        if (payload.action) {
          payload = {}
          actionSkipped = true
        }
        console.warn(JSON.stringify({ event: 'runner.browser_retry', ...(error instanceof RunnerHttpError ? { status: error.status } : {}) }))
      }
    }
    return { untrusted: true, phase: 'preparing', ...(actionSkipped ? { actionConfirmation: 'unknown' } : {}) }
  }
  async request(path: string, body?: BodyInit, contentType?: string, signal?: AbortSignal) {
    const response = await fetch(new URL(path, this.base), { method: 'POST', redirect: 'error', body,
      headers: { 'x-nexo-runner-token': this.token, ...(contentType ? { 'content-type': contentType } : {}) },
      signal: signal ?? AbortSignal.timeout(17_000),
    })
    if (!response.ok) { await response.body?.cancel(); throw new RunnerHttpError(response.status) }
    return response
  }
}

export class HttpRunnerStore implements RunnerStore {
  private messagesHandlers = new Set<(rows: MissionMessage[]) => void>()
  private missionHandlers = new Set<(row: MissionRecord) => void>()
  private controller?: AbortController
  private snapshot() { return this.http.command<Snapshot>('state') }
  private readonly http: RunnerHttp
  constructor(http: RunnerHttp) { this.http = http }

  async mission() {
    const { mission, context } = await this.snapshot()
    const [id, object] = (mission.sessionRef ?? '').split(':')
    return { ...mission, context, ...(id && object ? { checkpoint: { id, object } } : {}) }
  }
  private checkpoint(payload: { sessionRef?: string; delivered?: string[]; events?: EventPayload[] }) {
    return this.http.command<{ eventSeq: number; at: number }>('checkpoint', { checkpointId: randomUUID(), ...payload })
  }
  async patch(fields: Partial<MissionRecord>) {
    await this.checkpoint(fields.checkpoint ? { sessionRef: fields.checkpoint.id + ':' + fields.checkpoint.object } : {})
  }
  async emit(payload: EventPayload) {
    const { eventSeq, at } = await this.checkpoint({ events: [payload] })
    return missionEvent(this.http.launch.missionId, eventSeq, payload, at)
  }
  async messages() { return (await this.snapshot()).messages }
  private watch(error: (error: Error) => void) {
    if (this.controller) return
    const { signal } = (this.controller = new AbortController())
    void (async () => {
      const response = await this.http.post('/internal/runner/signals', undefined, signal)
      if (!response.body) throw new Error('El canal de señales no está disponible.')
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += value
        let index
        while ((index = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, index)
          buffer = buffer.slice(index + 2)
          const [event, data] = frame.split('\n')
          if (!data?.startsWith('data: ')) continue
          if (event === 'event: mission') {
            const mission = JSON.parse(data.slice(6)) as MissionRecord
            for (const handle of this.missionHandlers) handle(mission)
            if (!['queued', 'running'].includes(mission.state)) { await reader.cancel(); return }
          } else if (event === 'event: messages') {
            for (const handle of this.messagesHandlers) handle(JSON.parse(data.slice(6)) as MissionMessage[])
          }
        }
      }
      if (!signal.aborted) throw new Error('El canal de señales se cerró.')
    })().catch(err => { if (!signal.aborted) error(err) })
  }
  private unwatch() { if (!this.messagesHandlers.size && !this.missionHandlers.size) this.controller?.abort() }
  watchMessages(handle: (rows: MissionMessage[]) => void, error: (error: Error) => void) {
    this.messagesHandlers.add(handle); this.watch(error)
    return () => { this.messagesHandlers.delete(handle); this.unwatch() }
  }
  watchMission(handle: (row: MissionRecord) => void, error: (error: Error) => void) {
    this.missionHandlers.add(handle); this.watch(error)
    return () => { this.missionHandlers.delete(handle); this.unwatch() }
  }
  async deliver(id: string) { await this.checkpoint({ delivered: [id] }) }
  async attention(id: string) { return (await this.snapshot()).attention.find(item => item.id === id) }
  async openAttention(item: AttentionItem) { await this.emit({ type: 'attention.requested', item }) }
  claim(id: string) { return this.http.command<Claim>('effect', { id }) }
  async complete(id: string, result: ToolResult) { await this.http.command('effect', { id, result }) }
  async artifact() {}
  async artifacts() { return (await this.snapshot()).artifactIds }
  async dailyUsage() { return { costCents: 0, extraCents: 0 } }
  async allowed() { return (await this.http.command<{ continue: boolean }>('budget')).continue }
  async recordTurn(usage: Tokens) {
    const cachedTokens = usage.cache_read_input_tokens ?? 0
    return (await this.http.command<{ continue: boolean }>('turn', { turnId: randomUUID(),
      inputTokens: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + cachedTokens,
      outputTokens: usage.output_tokens ?? 0, cachedTokens })).continue
  }
}
