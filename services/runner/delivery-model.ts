import type { Tokens } from './budget.ts'
import { reviseOutputTokens, modelRequestTimeoutMs } from './model-limits.ts'
import type { HttpRunnerStore, RunnerHttp } from './remote.ts'

export type Block = { type: 'text'; text: string } |
  { type: 'image'; source: { type: 'base64'; media_type: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'; data: string } } |
  { type: 'document'; source: { type: 'base64'; media_type: 'application/pdf'; data: string } }
export type ModelRoute = '/internal/model' | '/internal/runner/review' | '/internal/runner/revise'

const stopReasons = ['end_turn', 'max_tokens', 'stop_sequence', 'tool_use', 'pause_turn', 'refusal'] as const
export type StopReason = typeof stopReasons[number] | 'other' | 'missing'
export type ModelReply = { text: string; stopReason: StopReason; outputTokens: number }

// Solo metadatos de una lista cerrada: nunca texto del modelo en los logs.
export function stopReasonLabel(value: unknown): StopReason {
  if (value === undefined || value === null) return 'missing'
  return stopReasons.find(reason => reason === value) ?? 'other'
}

export function modelRequests(remote: Pick<RunnerHttp, 'post' | 'launch'>, store: Pick<HttpRunnerStore, 'allowed' | 'recordTurn'>) {
  /** `pick` (P08): modelo y esfuerzo explícitos; el broker solo los respeta con `broker.multi` encendida. */
  return async function request(route: ModelRoute, system: string, content: Block[], signal?: AbortSignal,
    pick?: { model: string; effort: string; maxTokens?: number }): Promise<ModelReply> {
    if (!await store.allowed()) throw new Error('No queda presupuesto para revisar la entrega.')
    const timeout = AbortSignal.timeout(modelRequestTimeoutMs)
    const started = Date.now()
    const reply = await remote.post(route, { launch: remote.launch, payload: {
      // Solo revise usa el tope de la pasarela: devuelve ediciones de varios archivos.
      max_tokens: pick?.maxTokens ?? (route === '/internal/runner/revise' ? reviseOutputTokens : 4096), system, messages: [{ role: 'user', content }],
      ...(pick ? { model: pick.model, output_config: { effort: pick.effort } } : {}),
    } }, signal ? AbortSignal.any([signal, timeout]) : timeout)
    const result = await reply.json() as { usage?: Tokens; content?: Block[]; stop_reason?: unknown }
    // El gasto se registra una vez y antes de decidir nada: un corte también se cobra.
    // Tanda 1c: sin `call`, el registro decía `effort: default` aunque se pidiera `medium`.
    if (result.usage && !await store.recordTurn(result.usage, undefined, { ...(pick ? { effort: pick.effort } : {}),
      latencyMs: Date.now() - started, stopReason: stopReasonLabel(result.stop_reason), status: reply.status })) throw new Error('Presupuesto de entrega agotado.')
    const output = result.usage?.output_tokens
    return {
      text: result.content?.filter(block => block.type === 'text').map(block => block.text).join('') ?? '',
      stopReason: stopReasonLabel(result.stop_reason),
      outputTokens: Number.isSafeInteger(output) && output! > 0 ? output! : 0,
    }
  }
}
