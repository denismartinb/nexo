// P07 · Fiabilidad de las llamadas a modelos: reintento con espera, limitador por modelo y orden de reserva.
import { MODELS, type ModelId } from '../../packages/contracts/src/router.ts'

/** Estados que merecen reintento con el mismo modelo: límite de cuota, saturación y no disponible. */
export const RETRYABLE = new Set([429, 503, 529])

/** Espera antes del intento `attempt` (1, 2, 3…): `retry-after` si viene (máx. 20 s); si no, 1 s, 2 s, 4 s con ±25 %. */
export function backoffMs(attempt: number, retryAfter?: string | null, random = Math.random) {
  const seconds = Number(retryAfter)
  if (retryAfter && Number.isFinite(seconds) && seconds >= 0) return Math.min(20_000, seconds * 1000)
  const base = 1000 * 2 ** (attempt - 1)
  return Math.round(base * (0.75 + random() * 0.5))
}

/**
 * Reserva por disponibilidad (no es escalada de calidad): otro Claude disponible que pueda conducir el bucle, de nivel 2
 * o más (Haiku no sustituye a un ejecutor), primero los de nivel más cercano y, a igual distancia, el de más nivel.
 * En dev19 hoy (Opus y Haiku) no hay reserva para Opus: se reintenta y, si no, falla como antes.
 */
export function fallbackOrder(current: string, allowed: readonly string[]): ModelId[] {
  const cur = MODELS[current as ModelId]
  if (!cur) return []
  return (allowed as ModelId[]).filter(m => m !== current && MODELS[m]?.family === 'claude' && MODELS[m].agentLoop && MODELS[m].tier >= 2)
    .sort((a, b) => Math.abs(MODELS[a].tier - cur.tier) - Math.abs(MODELS[b].tier - cur.tier) || MODELS[b].tier - MODELS[a].tier)
}

/** Limitador de concurrencia por modelo (FIFO). Esperar más de `maxWaitMs` devuelve `false`: el llamante responde 429. */
export class ModelLimiter {
  private active = new Map<string, number>()
  private queues = new Map<string, (() => void)[]>()
  private limits: Record<string, number>
  private fallback: number
  constructor(limits: Record<string, number> = {}, fallback = 32) { this.limits = limits; this.fallback = fallback }
  private limit(model: string) { return this.limits[model] ?? this.fallback }
  inFlight(model: string) { return this.active.get(model) ?? 0 }

  async acquire(model: string, maxWaitMs = 60_000, signal?: AbortSignal): Promise<(() => void) | false> {
    if (this.inFlight(model) >= this.limit(model)) {
      const queue = this.queues.get(model) ?? []
      this.queues.set(model, queue)
      const admitted = await new Promise<boolean>(resolve => {
        const wake = () => { clearTimeout(timer); signal?.removeEventListener('abort', drop); resolve(true) }
        const drop = () => { const i = queue.indexOf(wake); if (i >= 0) queue.splice(i, 1); clearTimeout(timer); resolve(false) }
        const timer = setTimeout(drop, maxWaitMs)
        signal?.addEventListener('abort', drop, { once: true })
        queue.push(wake)
      })
      if (!admitted) return false
    } else this.active.set(model, this.inFlight(model) + 1)
    let released = false
    return () => {
      if (released) return
      released = true
      const next = this.queues.get(model)?.shift()
      if (next) next() // el hueco pasa directamente al siguiente: `active` no cambia
      else this.active.set(model, this.inFlight(model) - 1)
    }
  }
}

/** «claude-opus-5-5=8,claude-haiku-5-5=16» → límites; lo que no se entiende se ignora. */
export function parseConcurrency(value: string | undefined): Record<string, number> {
  const out: Record<string, number> = {}
  for (const pair of (value ?? '').split(',')) {
    const [model, n] = pair.split('=').map(s => s?.trim())
    if (model && MODELS[model as ModelId] && Number.isInteger(Number(n)) && Number(n) > 0) out[model] = Number(n)
  }
  return out
}

/** Traspaso escrito al abrir un hilo nuevo con otro modelo (CLAUDE.md: no se reanuda una sesión con otro modelo). */
export function handoffPrompt(goal: string, from: string, to: string, partial: string) {
  return [`Traspaso: esta misión la llevaba ${MODELS[from as ModelId]?.label ?? from}, que no está disponible ahora; la sigues tú (${MODELS[to as ModelId]?.label ?? to}) en un hilo nuevo.`,
    'Objetivo (no lo cambies): ' + goal,
    partial ? 'Lo último que se había dicho al usuario: ' + partial.slice(0, 2000) : 'Aún no se había entregado nada.',
    'Las fuentes y entregas guardadas están en el espacio de trabajo: revísalas antes de seguir. No repitas acciones externas ni escrituras ya aprobadas; completa solo lo pendiente.',
  ].join('\n')
}
