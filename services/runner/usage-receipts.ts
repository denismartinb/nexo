import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { Tokens } from './budget.ts'
import { tokenCounters } from './turn-failure.ts'

const counters = ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'] as const

// Uso de una respuesta del modelo leído del protocolo: message_start trae la entrada y
// message_delta los contadores acumulados finales. Los frames del SDK no traen el output final.
/** Lo que se sabe de una llamada al modelo además de sus tokens (P03, evento model.call). */
export type CallMeta = {
  effort?: string
  latencyMs?: number
  stopReason?: string
  retries?: number
  status?: number
  model?: string
}

export class ResponseUsage {
  id?: string
  /** P27: el modelo que respondió (el broker puede elegir otro que el de la misión). La API lo cobra con su precio. */
  model?: string
  tokens: Tokens = {}
  complete = false
  stopReason?: string
  meta: CallMeta = {}
  private buffer = ''
  private merge(value: unknown) {
    const next = tokenCounters(value)
    for (const key of counters) if (next[key] !== undefined) this.tokens[key] = Math.max(this.tokens[key] ?? 0, next[key])
  }
  private event(data: string) {
    let frame: { type?: string; message?: { id?: unknown; model?: unknown; usage?: unknown }; usage?: unknown }
    try { frame = JSON.parse(data) } catch { return }
    if (frame.type === 'message_start' && frame.message) {
      if (typeof frame.message.id === 'string') this.id = frame.message.id
      if (typeof frame.message.model === 'string') this.model = frame.message.model.slice(0, 60)
      this.merge(frame.message.usage)
    }
    if (frame.type === 'message_delta') {
      this.merge(frame.usage)
      const reason = (frame as { delta?: { stop_reason?: unknown } }).delta?.stop_reason
      if (typeof reason === 'string') this.stopReason = reason
    }
    if (frame.type === 'message_stop') this.complete = true
  }
  // Devuelve true cuando el frame recibido cierra el mensaje.
  push(text: string) {
    this.buffer = (this.buffer + text).replaceAll('\r\n', '\n')
    let index
    while ((index = this.buffer.indexOf('\n\n')) >= 0) {
      const frame = this.buffer.slice(0, index)
      this.buffer = this.buffer.slice(index + 2)
      const data = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
      if (data) this.event(data)
    }
    return this.complete
  }
  json(body: string) {
    try {
      const message = JSON.parse(body) as { id?: unknown; type?: unknown; model?: unknown; usage?: unknown; stop_reason?: unknown }
      if (message.type !== 'message') return
      if (typeof message.id === 'string') this.id = message.id
      if (typeof message.model === 'string') this.model = message.model.slice(0, 60)
      if (typeof message.stop_reason === 'string') this.stopReason = message.stop_reason
      this.merge(message.usage)
      this.complete = true
    } catch { /* sin uso legible */ }
  }
  get spent() { return counters.some(key => (this.tokens[key] ?? 0) > 0) }
}

export type ReceiptSink = (turnId: string, usage: Tokens, call?: CallMeta) => Promise<boolean>

// Recibos idempotentes por respuesta del modelo. Un recibo sin confirmar bloquea todo
// gasto posterior: el contador nunca va por detrás del consumo real.
export class ModelReceipts {
  stopped = false
  failed = false
  private readonly sink: ReceiptSink
  private readonly attempts: number
  private readonly retryMs: number
  private readonly confirmed = new Set<string>()
  constructor(sink: ReceiptSink, options: { attempts?: number; retryMs?: number } = {}) {
    this.sink = sink
    this.attempts = options.attempts ?? 6
    this.retryMs = options.retryMs ?? 500
  }
  get blocked() { return this.stopped || this.failed }
  async confirm(usage: ResponseUsage) {
    if (!usage.spent) return !this.stopped
    const turnId = 'model:' + (usage.id && /^[\w.-]{1,200}$/.test(usage.id) ? usage.id : randomUUID())
    if (this.confirmed.has(turnId)) return !this.stopped
    for (let attempt = 0; ; attempt++) {
      try {
        const allowed = await this.sink(turnId, usage.tokens, { ...usage.meta, ...(usage.stopReason ? { stopReason: usage.stopReason } : {}), ...(usage.model ? { model: usage.model } : {}) })
        this.confirmed.add(turnId)
        if (!allowed) this.stopped = true
        return allowed
      } catch (error) {
        const status = (error as { status?: number }).status
        if (attempt + 1 >= this.attempts || (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429)) {
          this.failed = true
          // Solo contadores: permite reconciliar exactamente sin exponer contenido.
          console.error(JSON.stringify({ event: 'runner.usage_receipt_failed', turnId, usage: usage.tokens }))
          throw error
        }
        await delay(Math.min(this.retryMs * 2 ** attempt, 8000))
      }
    }
  }
}
