// P06 · Adaptador de llamada única a Gemini en Vertex (`global`): segundas opiniones (P08), búsqueda (P09), extracción.
// Gemini no conduce el bucle del agente (MODELS[m].agentLoop = false); aquí entra un prompt y sale texto y uso.
// Esfuerzo explícito: en Gemini 4 y 3.x se traduce a `thinkingLevel`; en 2.5 a `thinkingBudget`. Si Vertex rechaza el
// parámetro (400), se repite una vez sin él y se registra: así un cambio de API no deja al modelo «no disponible».
import type { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'
import { MODELS, costOf, type Effort, type ModelId } from '../../packages/contracts/src/router.ts'

export const GEMINI_MODELS = (Object.keys(MODELS) as ModelId[]).filter(m => MODELS[m].family === 'gemini')
export const geminiInput = z.strictObject({
  model: z.enum(GEMINI_MODELS as [ModelId, ...ModelId[]]),
  effort: z.enum(['low', 'medium', 'high', 'xhigh']),
  system: z.string().max(20_000).optional(),
  prompt: z.string().min(1).max(400_000),
  maxOutputTokens: z.number().int().min(1).max(65_536).default(8_192),
  json: z.boolean().default(false),
  thread: z.string().regex(/^[a-z_]{1,32}$/).default('llamada'),
})
export type GeminiInput = z.input<typeof geminiInput>
export type GeminiResult = { model: ModelId; effort: Effort; text: string; usage: { input: number; output: number }; costCents: number;
  status: number; latencyMs: number; thinking: 'level' | 'budget' | 'none'; finishReason?: string }

export function thinkingFor(model: ModelId, effort: Effort): { thinkingConfig?: Record<string, unknown>; kind: GeminiResult['thinking'] } {
  if (model === 'gemini-2.5-flash') return { kind: 'budget', thinkingConfig: { thinkingBudget: effort === 'low' ? 0 : effort === 'medium' ? 2_048 : 8_192 } }
  return { kind: 'level', thinkingConfig: { thinkingLevel: effort === 'low' ? 'low' : 'high' } }
}

type Client = { request<T>(o: Record<string, unknown>): Promise<{ status: number; data: T }> }
type Log = (line: Record<string, unknown>) => void
const defaultLog: Log = l => console.log(JSON.stringify(l))

/**
 * Llamada de bajo nivel a `generateContent` en `global` con esfuerzo explícito y registro `model.call` con coste.
 * La usan `callGemini` (texto) y la búsqueda (P09, con `tools: [{ googleSearch: {} }]` y la tarifa por búsqueda).
 */
export async function generate(auth: Pick<GoogleAuth, 'getClient'>, project: string, o: {
  model: ModelId; effort: Effort; thread: string; contents: unknown[]; system?: string; maxOutputTokens: number
  json?: boolean; temperature?: number; tools?: unknown[]; searches?: number; timeoutMs?: number
}, signal?: AbortSignal, log: Log = defaultLog) {
  const effort = MODELS[o.model].efforts.includes(o.effort) ? o.effort : MODELS[o.model].defaultEffort
  const client = await auth.getClient() as unknown as Client
  const url = `https://aiplatform.googleapis.com/v1/projects/${project}/locations/global/publishers/google/models/${o.model}:generateContent`
  const think = thinkingFor(o.model, effort)
  const body = (withThinking: boolean) => ({
    contents: o.contents, ...(o.system ? { systemInstruction: { parts: [{ text: o.system }] } } : {}), ...(o.tools ? { tools: o.tools } : {}),
    generationConfig: { maxOutputTokens: o.maxOutputTokens, ...(o.temperature !== undefined ? { temperature: o.temperature } : {}),
      ...(o.json ? { responseMimeType: 'application/json' } : {}), ...(withThinking && think.thinkingConfig ? { thinkingConfig: think.thinkingConfig } : {}) },
  })
  const started = Date.now()
  const send = (withThinking: boolean) => client.request<any>({ url, method: 'POST', data: body(withThinking), timeout: o.timeoutMs ?? 300_000, retry: false, signal })
  let thinking = think.kind
  let response: { status: number; data: any }
  try {
    try { response = await send(true) }
    catch (error) {
      if ((error as { response?: { status?: number } }).response?.status !== 400 || !think.thinkingConfig) throw error
      log({ event: 'gemini.param_rejected', model: o.model, param: think.kind })
      thinking = 'none'
      response = await send(false)
    }
  } catch (error) {
    const status = Number((error as { response?: { status?: number } }).response?.status) || 0
    log({ event: 'model.call', thread: o.thread, model: o.model, effort, ok: false, status, latencyMs: Date.now() - started })
    throw Object.assign(new Error('Gemini no ha podido completar la llamada.'), { status })
  }
  const u = response.data?.usageMetadata ?? {}
  const usage = { input: u.promptTokenCount ?? 0, output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) }
  const candidate = response.data?.candidates?.[0]
  const costCents = costOf(o.model, { ...usage, ...(o.searches ? { searches: o.searches } : {}) })
  const latencyMs = Date.now() - started
  log({ event: 'model.call', thread: o.thread, model: o.model, effort, ok: true, inputTokens: usage.input, outputTokens: usage.output,
    status: response.status, latencyMs, stopReason: candidate?.finishReason, ...(o.searches ? { searches: o.searches } : {}), costCents })
  return { data: response.data, effort, usage, costCents, status: response.status, latencyMs, thinking, candidate }
}

export async function callGemini(auth: Pick<GoogleAuth, 'getClient'>, project: string, raw: GeminiInput, signal?: AbortSignal,
  log: Log = defaultLog): Promise<GeminiResult> {
  const input = geminiInput.parse(raw)
  const r = await generate(auth, project, { model: input.model, effort: input.effort, thread: input.thread, system: input.system,
    contents: [{ role: 'user', parts: [{ text: input.prompt }] }], maxOutputTokens: input.maxOutputTokens, json: input.json }, signal, log)
  const text = (r.candidate?.content?.parts ?? []).filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text ?? '').join('')
  return { model: input.model, effort: r.effort, text, usage: r.usage, costCents: r.costCents, status: r.status, latencyMs: r.latencyMs,
    thinking: r.thinking, finishReason: r.candidate?.finishReason }
}
