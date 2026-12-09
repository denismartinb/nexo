// P04 · Qué modelos del equipo responden en este entorno. Es el `available` de PolicyCtx (packages/contracts/src/router.ts):
// el enrutador y el equipo solo eligen entre estos, así que el código funciona con lo que haya y mejora solo
// cuando se activa algo más (cuota de Fable, alta de Sonnet), sin desplegar.
//
// Fuente, por orden: NEXO_MODELS_AVAILABLE (lista fija, para pruebas o para forzar) › sonda real › tabla del contrato
// (MODELS[m].dev19, medido el 7-dic-2026) mientras no haya sonda o en modo local.
// La sonda se refresca cada NEXO_MODELS_PROBE_MINUTES (360 por defecto) al leerla: devuelve lo último conocido y
// refresca aparte. Un fallo transitorio (5xx, red) no tumba un modelo que respondía: conserva su último estado.
import { ALL_MODELS, MODELS, costOf, type ModelId } from '../../packages/contracts/src/router.ts'
import type { ProbeCall } from './model-catalog.ts'

export type ProbeState = 'ok' | 'quota' | 'off' | 'error'
export type ModelProbe = { model: ModelId; state: ProbeState; status: number; latencyMs: number; at: number }
export type AvailabilitySnapshot = { source: 'env' | 'probe' | 'static'; at: number | null; available: ModelId[]; models: ModelProbe[] }

/** 2xx válido = responde · 429 = activado sin cuota · 404/403 = no activado o sin permiso · resto = fallo transitorio. */
export function classify(call: Pick<ProbeCall, 'status' | 'valid'>): ProbeState {
  if (call.valid) return 'ok'
  if (call.status === 429) return 'quota'
  if (call.status === 404 || call.status === 403) return 'off'
  return 'error'
}

export function parseModelList(value: string | undefined): ModelId[] | undefined {
  if (!value?.trim()) return undefined
  const ids = value.split(',').map(s => s.trim()).filter(Boolean)
  const unknown = ids.filter(id => !(ALL_MODELS as string[]).includes(id))
  if (unknown.length) throw new Error('NEXO_MODELS_AVAILABLE con modelos desconocidos: ' + unknown.join(', '))
  return ids as ModelId[]
}

type Options = {
  probe?: (model: ModelId) => Promise<ProbeCall>
  fixed?: ModelId[]
  ttlMs?: number
  /** La primera lectura espera a la sonda como mucho esto; después responde con la tabla del contrato y la sonda sigue aparte. */
  firstWaitMs?: number
  now?: () => number
  log?: (line: Record<string, unknown>) => void
}

export class ModelAvailability {
  private options: Required<Pick<Options, 'ttlMs' | 'now' | 'log' | 'firstWaitMs'>> & Options
  private last?: { at: number; models: ModelProbe[] }
  private running?: Promise<void>
  constructor(options: Options) {
    this.options = { ttlMs: 6 * 3_600_000, firstWaitMs: 1_500, now: Date.now, log: line => console.log(JSON.stringify(line)), ...options }
  }

  /**
   * Lista para PolicyCtx.available. La primera vez espera a la sonda como mucho `firstWaitMs`: en la prueba en dev19
   * (9-dic) un modelo que no respondía tuvo 12 s la creación de la misión con el botón en «Pidiendo…». Después nunca bloquea.
   */
  async available(): Promise<ModelId[]> { return (await this.snapshot()).available }

  async snapshot(): Promise<AvailabilitySnapshot> {
    const { fixed, probe, now, ttlMs } = this.options
    if (fixed) return { source: 'env', at: null, available: fixed, models: [] }
    const table = (): AvailabilitySnapshot => ({ source: 'static', at: null, available: ALL_MODELS.filter(m => MODELS[m].dev19 === 'ok'), models: [] })
    if (!probe) return table()
    if (!this.last) {
      const first = this.refresh().catch(() => {})
      let timer: NodeJS.Timeout | undefined
      await Promise.race([first, new Promise(resolve => { timer = setTimeout(resolve, this.options.firstWaitMs) })])
      clearTimeout(timer)
      if (!this.last) return table()
    }
    else if (now() - this.last.at >= ttlMs) void this.refresh().catch(() => {})
    const models = this.last!.models
    return { source: 'probe', at: this.last!.at, available: models.filter(m => m.state === 'ok').map(m => m.model), models }
  }

  /** Sondea todos los modelos del contrato a la vez. Una sola sonda en vuelo por proceso. */
  refresh(): Promise<void> {
    if (this.options.fixed || !this.options.probe) return Promise.resolve()
    this.running ??= this.probeAll().finally(() => { this.running = undefined })
    return this.running
  }

  private async probeAll() {
    const { probe, now, log } = this.options
    const at = now()
    const models = await Promise.all(ALL_MODELS.map(async model => {
      const call = await probe!(model).catch((): ProbeCall => ({ status: 0, valid: false, latencyMs: 0, effort: 'default', usage: { input: 0, output: 0 } }))
      let state = classify(call)
      const before = this.last?.models.find(m => m.model === model)
      if (state === 'error' && before) state = before.state
      log({ event: 'model.call', thread: 'sonda', model, effort: call.effort, inputTokens: call.usage.input, outputTokens: call.usage.output,
        status: call.status, latencyMs: call.latencyMs, ok: call.valid, costCents: costOf(model, call.usage) })
      return { model, state, status: call.status, latencyMs: call.latencyMs, at }
    }))
    this.last = { at, models }
    log({ event: 'models.available', available: models.filter(m => m.state === 'ok').map(m => m.model),
      states: Object.fromEntries(models.map(m => [m.model, m.state])) })
  }
}
