// P03 · Registro por llamada a un modelo y su coste con la tabla única (MODELS en packages/contracts/src/router.ts).
import { z } from 'zod'
import { costOf, MODELS, type ModelId } from '../../packages/contracts/src/router.ts'

/** Lo que el Runner sabe de la llamada además de sus tokens (model-relay.ts). */
export const callMeta = z.object({
  effort: z.string().max(16).optional(),
  latencyMs: z.number().int().min(0).max(24 * 3600_000).optional(),
  stopReason: z.string().max(40).optional(),
  retries: z.number().int().min(0).max(100).optional(),
  status: z.number().int().min(100).max(599).optional(),
  /** P27: modelo que respondió según Vertex (puede llevar sufijo de versión). Solo se cobra con él si el broker podía usarlo. */
  model: z.string().max(60).optional(),
}).strict()
export type CallMeta = z.infer<typeof callMeta>

export type CallTokens = { inputTokens: number; outputTokens: number; cachedTokens: number; cacheCreationTokens?: number }

/** `scripted` (pruebas sin red) se cobra como Opus para que los topes se ejerciten igual que en real. */
export function priceKey(model: string): ModelId | undefined {
  if (model === 'scripted') return 'claude-opus-5-5'
  return Object.hasOwn(MODELS, model) ? model as ModelId : undefined
}

/** Coste en micro-céntimos. `inputTokens` incluye la caché leída y la escrita, como llega del Runner. */
export function callCostMicroCents(model: string, t: CallTokens) {
  const key = priceKey(model)
  if (!key) return undefined
  const creation = t.cacheCreationTokens ?? 0
  return Math.round(costOf(key, { input: t.inputTokens - t.cachedTokens - creation, output: t.outputTokens,
    cacheRead: t.cachedTokens, cacheWrite: creation }) * 1_000_000)
}

/** Recibo acumulado por modelo dentro de la misión. */
export type ModelReceipt = { calls: number; inputTokens: number; outputTokens: number; cachedTokens: number; costMicroCents: number }
export function addReceipt(receipts: Record<string, ModelReceipt> | undefined, model: string, t: CallTokens, costMicroCents: number) {
  const next = { ...receipts }
  const r = next[model] ?? { calls: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, costMicroCents: 0 }
  next[model] = { calls: r.calls + 1, inputTokens: r.inputTokens + t.inputTokens, outputTokens: r.outputTokens + t.outputTokens,
    cachedTokens: r.cachedTokens + t.cachedTokens, costMicroCents: r.costMicroCents + costMicroCents }
  return next
}

/** Evento model.call: sin contenido, solo contadores. Va a Cloud Logging como JSON estructurado. */
export function modelCallEvent(missionId: string, turnId: string, model: string, t: CallTokens, costMicroCents: number, meta: CallMeta = {}) {
  // Sin campos undefined: el registro se guarda en Firestore con el turno, que los rechaza y tumba la transacción
  // (línea base del 8-dic: 500 en cada entrega, cuyo revisor no manda latencia ni parada).
  return { event: 'model.call', missionId, turnId, thread: 'mision', model, effort: meta.effort ?? 'default',
    inputTokens: t.inputTokens, outputTokens: t.outputTokens, cachedTokens: t.cachedTokens, cacheCreationTokens: t.cacheCreationTokens ?? 0,
    ...(meta.latencyMs !== undefined ? { latencyMs: meta.latencyMs } : {}), ...(meta.stopReason !== undefined ? { stopReason: meta.stopReason } : {}),
    retries: meta.retries ?? 0, costCents: costMicroCents / 1_000_000 }
}

/** P27: el id de la tabla para el modelo que dice la respuesta («claude-haiku-5-5» o «claude-haiku-5-5@2026…»). */
export function respondedModel(reported: string | undefined): ModelId | undefined {
  if (!reported) return undefined
  const base = reported.split('@')[0]
  return (Object.keys(MODELS) as ModelId[]).find(id => base === id || base.startsWith(id + '-v') || base.startsWith(id + '-2'))
}
