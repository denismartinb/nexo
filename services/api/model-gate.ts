// P13 · Puerta de la API para llamadas sueltas a Vertex (fuera del bucle del agente): título de la misión, embeddings
// de memoria y del enrutador. Lo mismo que exige el broker del Runner: modelo y esfuerzo explícitos, lista permitida
// (la sonda de P04) y registro con coste de la tabla única. Nadie más en la API llama a Vertex para esto.
import { performance } from 'node:perf_hooks'
import { GoogleAuth } from 'google-auth-library'
import { EMBEDDING_MODEL, embeddingCost, MODELS, type Effort, type ModelId } from '../../packages/contracts/src/router.ts'
import { callCostMicroCents, modelCallEvent, type CallTokens } from './model-calls.ts'
import { Problem } from './mission.ts'
import { traceHeaders } from './observability.ts'

export class ModelUnavailable extends Error {}

export type ClaudeCall = {
  model: ModelId; effort: Effort; system: string; user: string; maxTokens: number; timeoutMs: number
  /** Para el registro: misión y propósito (title, route…). */
  missionId?: string; purpose: string; signal?: AbortSignal
  /** Salida estructurada (`output_config.format`). Si Vertex la rechaza (400), se repite sin ella y se recuerda. */
  schema?: Record<string, unknown>
}
export type ClaudeResult = { text: string; model: ModelId; tokens: CallTokens; costMicroCents: number; latencyMs: number; stopReason?: string }

type VertexResponse = { content?: { type?: string; text?: string }[]; stop_reason?: string
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } }

export class ApiModelGate {
  private readonly project: string
  private readonly location: string
  private readonly auth: GoogleAuth
  private readonly available: () => Promise<ModelId[]>
  /** Vertex rechazó `output_config.format` una vez: no se vuelve a mandar en este proceso. */
  private formatRejected = false
  constructor(project: string, { location = 'global', available, auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' }) }:
    { location?: string; available: () => Promise<ModelId[]>; auth?: GoogleAuth }) {
    this.project = project; this.location = location; this.available = available; this.auth = auth
  }

  /** ¿Está el modelo en la lista permitida de este entorno? */
  async usable(model: ModelId) { return (await this.available().catch(() => [] as ModelId[])).includes(model) }

  /** Una llamada a Claude en Vertex. Falla con ModelUnavailable si el modelo no está en la lista permitida. */
  async claude(call: ClaudeCall): Promise<ClaudeResult> {
    const card = MODELS[call.model]
    if (card?.family !== 'claude' || !card.efforts.includes(call.effort)) throw new ModelUnavailable(call.model + ' / ' + call.effort)
    if (!await this.usable(call.model)) throw new ModelUnavailable(call.model)
    const host = this.location === 'global' ? 'aiplatform.googleapis.com' : `${this.location}-aiplatform.googleapis.com`
    const url = `https://${host}/v1/projects/${this.project}/locations/${this.location}/publishers/anthropic/models/${call.model}:rawPredict`
    const started = performance.now()
    let status: number | undefined
    try {
      const client = await this.auth.getClient()
      const send = (format: boolean) => client.request<VertexResponse>({
        url, method: 'POST', headers: traceHeaders(), timeout: call.timeoutMs, retry: false, signal: call.signal,
        data: { anthropic_version: 'vertex-2023-10-16', max_tokens: call.maxTokens, system: call.system,
          output_config: { effort: call.effort, ...(format ? { format: { type: 'json_schema', schema: call.schema } } : {}) },
          messages: [{ role: 'user', content: call.user }] },
      })
      const structured = !!call.schema && !this.formatRejected
      const { data } = await send(structured).catch(async error => {
        if (!structured || (error as { response?: { status?: number } }).response?.status !== 400) throw error
        this.formatRejected = true
        console.log(JSON.stringify({ event: 'claude.param_rejected', thread: call.purpose, model: call.model, param: 'output_config.format' }))
        return send(false)
      })
      const u = data.usage ?? {}
      const cachedTokens = u.cache_read_input_tokens ?? 0, cacheCreationTokens = u.cache_creation_input_tokens ?? 0
      const tokens: CallTokens = { inputTokens: (u.input_tokens ?? 0) + cachedTokens + cacheCreationTokens, outputTokens: u.output_tokens ?? 0, cachedTokens, cacheCreationTokens }
      const costMicroCents = callCostMicroCents(call.model, tokens) ?? 0
      const latencyMs = Math.round(performance.now() - started)
      console.log(JSON.stringify({ ...modelCallEvent(call.missionId ?? '', call.purpose, call.model, tokens, costMicroCents,
        { effort: call.effort, latencyMs, ...(data.stop_reason ? { stopReason: data.stop_reason } : {}) }), thread: call.purpose }))
      const text = (data.content ?? []).filter(part => part.type === 'text').map(part => part.text ?? '').join('')
      return { text, model: call.model, tokens, costMicroCents, latencyMs, ...(data.stop_reason ? { stopReason: data.stop_reason } : {}) }
    } catch (error) {
      status = (error as { response?: { status?: number } }).response?.status
      console.log(JSON.stringify({ event: 'model.error', thread: call.purpose, missionId: call.missionId ?? '', model: call.model,
        status: status ?? null, latencyMs: Math.round(performance.now() - started) }))
      throw error
    }
  }

  /** Embedding de 256 dimensiones (gemini-embedding-001). Coste con EMBEDDING_CENTS_PER_MTOK. */
  async embed(text: string, task: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY', purpose = 'memory') {
    const client = await this.auth.getClient()
    try {
      const { data } = await client.request<{ predictions?: { embeddings?: { values?: number[] } }[] }>({
        url: `https://aiplatform.googleapis.com/v1/projects/${this.project}/locations/global/publishers/google/models/${EMBEDDING_MODEL}:predict`,
        method: 'POST', timeout: 10_000, retry: false,
        data: { instances: [{ content: text, task_type: task }], parameters: { outputDimensionality: 256 } },
      })
      const values = data.predictions?.[0]?.embeddings?.values
      if (values?.length === 256 && values.every(Number.isFinite)) {
        console.log(JSON.stringify({ event: 'embedding.call', thread: purpose, model: EMBEDDING_MODEL, chars: text.length, costCents: embeddingCost(text.length) }))
        return values
      }
    } catch {}
    throw new Problem(503, 'La memoria no está disponible en este momento.')
  }
}
