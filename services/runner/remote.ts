import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { AttentionItem, RunnerLaunch } from '../../packages/contracts/src/events.ts'
import type { Tokens } from './budget.ts'
import type { CallMeta } from './usage-receipts.ts'
import { missionEvent, type EventPayload } from './events.ts'
import type { Claim, MissionMessage, MissionRecord, RunnerStore, ToolResult } from './store.ts'

type Snapshot = { mission: MissionRecord & { sessionRef?: string }; context?: string; messages: MissionMessage[]; attention: AttentionItem[]; artifactIds: string[] }

export class RunnerHttpError extends Error {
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
  private messagesHandlers = new Map<(rows: MissionMessage[]) => void, (error: Error) => void>()
  private missionHandlers = new Map<(row: MissionRecord) => void, (error: Error) => void>()
  private controller?: AbortController
  private snapshot() { return this.http.command<Snapshot>('state') }
  private readonly http: RunnerHttp
  constructor(http: RunnerHttp) { this.http = http }

  async mission() {
    const { mission, context } = await this.snapshot()
    const [id, object] = (mission.sessionRef ?? '').split(':')
    return { ...mission, context, ...(id && object ? { checkpoint: { id, object } } : {}) }
  }
  private checkpoint(payload: { sessionRef?: string; delivered?: string[]; events?: EventPayload[]; interrupted?: true }) {
    return this.http.command<{ eventSeq: number; at: number }>('checkpoint', { checkpointId: randomUUID(), ...payload })
  }
  async interrupted() { await this.checkpoint({ interrupted: true }) }
  async patch(fields: Partial<MissionRecord>) {
    await this.checkpoint(fields.checkpoint ? { sessionRef: fields.checkpoint.id + ':' + fields.checkpoint.object } : {})
  }
  async emit(payload: EventPayload) {
    const { eventSeq, at } = await this.checkpoint({ events: [payload] })
    return missionEvent(this.http.launch.missionId, eventSeq, payload, at)
  }
  async suspend(wait: Extract<EventPayload, { type: 'mission.waiting' }>['wait'], checkpoint: MissionRecord['checkpoint'], delivered: string[]) {
    await this.checkpoint({ ...(checkpoint ? { sessionRef: checkpoint.id + ':' + checkpoint.object } : {}),
      delivered, events: [{ type: 'mission.waiting', wait }] })
  }
  async messages() { return (await this.snapshot()).messages }
  private watch() {
    if (this.controller) return
    const controller = (this.controller = new AbortController())
    const { signal } = controller
    void this.followSignals(signal).catch(error => {
      if (!signal.aborted) {
        for (const handle of new Set([...this.messagesHandlers.values(), ...this.missionHandlers.values()])) handle(error)
      }
    }).finally(() => { if (this.controller === controller) this.controller = undefined })
  }
  private async followSignals(signal: AbortSignal) {
    let failedSince = Date.now()
    let failures = 0
    while (!signal.aborted) {
      const connection = new AbortController()
      const remaining = Math.max(1, 30_000 - (Date.now() - failedSince))
      const deadline = setTimeout(() => connection.abort(), Math.min(17_000, remaining))
      const link = AbortSignal.any([signal, connection.signal])
      let idle: ReturnType<typeof setTimeout> | undefined
      let received = false
      let lastError: unknown = new Error('El canal de señales no está disponible.')
      try {
        const response = await this.http.post('/internal/runner/signals', undefined, link)
        if (!response.body) throw lastError
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
        try {
          let buffer = ''
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            clearTimeout(idle)
            idle = setTimeout(() => connection.abort(), 45_000)
            buffer = (buffer + value).replaceAll('\r\n', '\n')
            let index
            while ((index = buffer.indexOf('\n\n')) >= 0) {
              const frame = buffer.slice(0, index)
              buffer = buffer.slice(index + 2)
              const [event, data] = frame.split('\n')
              if (!data?.startsWith('data: ')) continue
              if (event === 'event: mission') {
                const mission = JSON.parse(data.slice(6)) as MissionRecord
                received = true
                failures = 0
                clearTimeout(deadline)
                for (const handle of this.missionHandlers.keys()) handle(mission)
                if (!['queued', 'running'].includes(mission.state)) return
              } else if (event === 'event: messages') {
                for (const handle of this.messagesHandlers.keys()) handle(JSON.parse(data.slice(6)) as MissionMessage[])
              }
            }
          }
        } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
      } catch (error) {
        if (signal.aborted) return
        if (error instanceof RunnerHttpError && error.status >= 400 && error.status < 500 && error.status !== 429) throw error
        lastError = error
      } finally {
        clearTimeout(deadline)
        clearTimeout(idle)
        connection.abort()
      }
      // Cloud Run cierra conexiones largas: la siguiente empieza con snapshots completos.
      if (received) failedSince = Date.now()
      if (++failures > 4 || Date.now() - failedSince >= 30_000) throw lastError
      await delay(Math.min(500 * 2 ** (failures - 1), 4000, Math.max(1, 30_000 - (Date.now() - failedSince))), undefined, { signal })
    }
  }
  private unwatch() {
    if (!this.messagesHandlers.size && !this.missionHandlers.size) {
      const controller = this.controller
      this.controller = undefined
      controller?.abort()
    }
  }
  watchMessages(handle: (rows: MissionMessage[]) => void, error: (error: Error) => void) {
    this.messagesHandlers.set(handle, error); this.watch()
    return () => { this.messagesHandlers.delete(handle); this.unwatch() }
  }
  watchMission(handle: (row: MissionRecord) => void, error: (error: Error) => void) {
    this.missionHandlers.set(handle, error); this.watch()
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
  async recordTurn(usage: Tokens, turnId: string = randomUUID(), call?: CallMeta) {
    const cachedTokens = usage.cache_read_input_tokens ?? 0
    return (await this.http.command<{ continue: boolean }>('turn', { turnId,
      inputTokens: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + cachedTokens,
      outputTokens: usage.output_tokens ?? 0, cachedTokens, cacheCreationTokens: usage.cache_creation_input_tokens ?? 0,
      ...(call ? { call } : {}) })).continue
  }
}
