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

export async function callGemini(auth: Pick<GoogleAuth, 'getClient'>, project: string, raw: GeminiInput, signal?: AbortSignal,
  log: (line: Record<string, unknown>) => void = l => console.log(JSON.stringify(l))): Promise<GeminiResult> {
  const input = geminiInput.parse(raw)
  const effort = MODELS[input.model].efforts.includes(input.effort) ? input.effort : MODELS[input.model].defaultEffort
  const client = await auth.getClient() as unknown as Client
  const url = `https://aiplatform.googleapis.com/v1/projects/${project}/locations/global/publishers/google/models/${input.model}:generateContent`
  const think = thinkingFor(input.model, effort)
  const body = (withThinking: boolean) => ({
    contents: [{ role: 'user', parts: [{ text: input.prompt }] }],
    ...(input.system ? { systemInstruction: { parts: [{ text: input.system }] } } : {}),
    generationConfig: { maxOutputTokens: input.maxOutputTokens, ...(input.json ? { responseMimeType: 'application/json' } : {}),
      ...(withThinking && think.thinkingConfig ? { thinkingConfig: think.thinkingConfig } : {}) },
  })
  const started = Date.now()
  const send = (withThinking: boolean) => client.request<any>({ url, method: 'POST', data: body(withThinking), timeout: 300_000, retry: false, signal })
  let thinking = think.kind
  let response: { status: number; data: any }
  try {
    try { response = await send(true) }
    catch (error) {
      if ((error as { response?: { status?: number } }).response?.status !== 400 || !think.thinkingConfig) throw error
      log({ event: 'gemini.param_rejected', model: input.model, param: think.kind })
      thinking = 'none'
      response = await send(false)
    }
  } catch (error) {
    const status = Number((error as { response?: { status?: number } }).response?.status) || 0
    log({ event: 'model.call', thread: input.thread, model: input.model, effort, ok: false, status, latencyMs: Date.now() - started })
    throw Object.assign(new Error('Gemini no ha podido completar la llamada.'), { status })
  }
  const u = response.data?.usageMetadata ?? {}
  const usage = { input: u.promptTokenCount ?? 0, output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) }
  const candidate = response.data?.candidates?.[0]
  const text = (candidate?.content?.parts ?? []).filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text ?? '').join('')
  const costCents = costOf(input.model, usage)
  const result: GeminiResult = { model: input.model, effort, text, usage, costCents, status: response.status, latencyMs: Date.now() - started,
    thinking, finishReason: candidate?.finishReason }
  log({ event: 'model.call', thread: input.thread, model: input.model, effort, ok: true, inputTokens: usage.input, outputTokens: usage.output,
    status: response.status, latencyMs: result.latencyMs, stopReason: candidate?.finishReason, costCents })
  return result
}
