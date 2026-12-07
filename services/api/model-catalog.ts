import { GoogleAuth } from 'google-auth-library'
import type { ClaudeWorker } from './claude.ts'
import { Problem } from './mission.ts'

export type VertexPublisher = 'google' | 'anthropic' | 'openai'
export type VertexModelConfig = { id: string; label: string; publisher: VertexPublisher; location: string; model: string }
export type PublicModel = { id: string; label: string; provider: 'claude' | 'vertex'; available: boolean; reason?: string }
export type ModelCatalogResponse = { default: string; models: PublicModel[] }

const persistedVertexModels: VertexModelConfig[] = [
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', publisher: 'google', location: 'europe-west1', model: 'gemini-2.5-flash' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', publisher: 'google', location: 'europe-west1', model: 'gemini-2.5-pro' },
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', publisher: 'google', location: 'global', model: 'gemini-2.5-flash-lite' },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash (preview)', publisher: 'google', location: 'global', model: 'gemini-3-flash-preview' },
  { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (preview)', publisher: 'google', location: 'global', model: 'gemini-3.1-pro-preview' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite', publisher: 'google', location: 'global', model: 'gemini-3.1-flash-lite' },
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', publisher: 'google', location: 'global', model: 'gemini-3.5-flash' },
  // P04: Gemini 4 solo responde en `global` (medido en mov-dev19 el 7-dic-2026). Argon tiene retirada anunciada: no se añade.
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', publisher: 'google', location: 'global', model: 'gemini-4-carbon' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', publisher: 'google', location: 'global', model: 'gemini-4-neon' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', publisher: 'google', location: 'global', model: 'gemini-4-hydrogen' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', publisher: 'google', location: 'global', model: 'gemini-3.5-flash-lite' },
  { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5 · Vertex', publisher: 'anthropic', location: 'global', model: 'claude-haiku-4-5' },
  { id: 'claude-opus-4-6', label: 'Claude Opus 4.6 · Vertex', publisher: 'anthropic', location: 'global', model: 'claude-opus-4-6' },
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6 · Vertex', publisher: 'anthropic', location: 'global', model: 'claude-sonnet-4-6' },
  { id: 'claude-opus-4-7', label: 'Claude Opus 4.7 · Vertex', publisher: 'anthropic', location: 'global', model: 'claude-opus-4-7' },
  { id: 'claude-sonnet-5', label: 'Claude Sonnet 5 · Vertex', publisher: 'anthropic', location: 'global', model: 'claude-sonnet-5' },
  { id: 'claude-opus-4-8', label: 'Claude Opus 4.8 · Vertex', publisher: 'anthropic', location: 'global', model: 'claude-opus-4-8' },
  { id: 'claude-fable-5', label: 'Claude Fable 5 · Vertex', publisher: 'anthropic', location: 'global', model: 'claude-fable-5' },
  { id: 'claude-opus-5', label: 'Claude Opus 5 · Vertex', publisher: 'anthropic', location: 'global', model: 'claude-opus-5' },
  { id: 'claude-fable-5-1', label: 'Claude Fable 5.1 · Vertex', publisher: 'anthropic', location: 'global', model: 'claude-fable-5-1' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 · Vertex', publisher: 'anthropic', location: 'global', model: 'claude-opus-5-5' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 · Vertex', publisher: 'anthropic', location: 'global', model: 'claude-sonnet-5-5' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2 · Vertex', publisher: 'anthropic', location: 'global', model: 'claude-fable-5-2' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 · Vertex', publisher: 'anthropic', location: 'global', model: 'claude-haiku-5-5' },
  { id: 'gpt-oss', label: 'GPT-OSS · Vertex', publisher: 'openai', location: 'us-central1', model: 'gpt-oss' },
  { id: 'gpt-oss-120b-maas', label: 'GPT-OSS 120B · Vertex', publisher: 'openai', location: 'us-central1', model: 'gpt-oss-120b-maas' },
]

export const vertexModels = persistedVertexModels.filter(({ id }) =>
  ['gemini-2.5-flash', 'gemini-2.5-pro', 'claude-opus-5-5'].includes(id))

export function findVertexModel(id: string) {
  return persistedVertexModels.find(candidate => candidate.id === id)
}

function host(location: string) { return location === 'global' ? 'aiplatform.googleapis.com' : `${location}-aiplatform.googleapis.com` }
function endpoint(project: string, config: VertexModelConfig) {
  const base = `https://${host(config.location)}/v1${config.publisher === 'openai' ? 'beta1' : ''}/projects/${project}/locations/${config.location}`
  if (config.publisher === 'openai') return `${base}/endpoints/openapi/chat/completions`
  return `${base}/publishers/${config.publisher}/models/${config.model}:${config.publisher === 'anthropic' ? 'rawPredict' : 'generateContent'}`
}

function validResponse(data: unknown, publisher: VertexPublisher) {
  if (!data || typeof data !== 'object') return false
  const response = data as Record<string, any>
  if (publisher === 'google') return Array.isArray(response.candidates) && response.candidates.some((candidate: any) =>
    Array.isArray(candidate?.content?.parts) && typeof candidate.finishReason === 'string')
  if (publisher === 'anthropic') return response.type === 'message' && response.role === 'assistant' &&
    typeof response.model === 'string' && Array.isArray(response.content) && typeof response.stop_reason === 'string'
  return Array.isArray(response.choices) && response.choices.some((choice: any) =>
    choice?.message && typeof choice.finish_reason === 'string')
}

export type ProbeCall = { status: number; valid: boolean; latencyMs: number; effort: string; usage: { input: number; output: number } }

/**
 * Una llamada mínima al modelo para saber si responde. Esfuerzo explícito (`low`) en Claude; en Gemini no se manda
 * nivel de pensamiento para no confundir «parámetro no admitido» con «modelo no disponible» (queda `default`).
 */
export async function probeModelCall(project: string, config: VertexModelConfig, auth: GoogleAuth): Promise<ProbeCall> {
  const client = await auth.getClient()
  const legacyGemini = config.publisher === 'google' && !config.model.startsWith('gemini-4')
  const data = config.publisher === 'google' ? {
    contents: [{ role: 'user', parts: [{ text: 'Responde únicamente OK.' }] }],
    generationConfig: { maxOutputTokens: 256, temperature: 0,
      ...(legacyGemini && config.model !== 'gemini-2.5-pro' ? { thinkingConfig: { thinkingBudget: 0 } } : {}) },
  } : config.publisher === 'anthropic' ? {
    anthropic_version: 'vertex-2023-10-16', max_tokens: 256, output_config: { effort: 'low' },
    system: 'Responde únicamente OK.', messages: [{ role: 'user', content: 'OK' }],
  } : { model: `openai/${config.model}`, messages: [{ role: 'user', content: 'Responde únicamente OK.' }], max_tokens: 256 }
  const effort = config.publisher === 'anthropic' ? 'low' : 'default'
  const started = Date.now()
  try {
    const response = await client.request<any>({ url: endpoint(project, config), method: 'POST', timeout: 12_000, retry: false, data })
    const u = response.data?.usage ?? response.data?.usageMetadata ?? {}
    return { status: response.status, valid: response.status >= 200 && response.status < 300 && validResponse(response.data, config.publisher),
      latencyMs: Date.now() - started, effort,
      usage: { input: u.input_tokens ?? u.promptTokenCount ?? 0, output: (u.output_tokens ?? u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) } }
  } catch (error) {
    const status = Number((error as { response?: { status?: number } }).response?.status)
    return { status: Number.isFinite(status) ? status : 0, valid: false, latencyMs: Date.now() - started, effort, usage: { input: 0, output: 0 } }
  }
}

export async function probeVertexModel(project: string, config: VertexModelConfig, auth: GoogleAuth) {
  const call = await probeModelCall(project, config, auth)
  if (call.valid) return { available: true }
  return { available: false, reason: call.status ? `HTTP ${call.status}${call.status < 300 ? ' · respuesta no válida' : ''}` : 'Probe fallida' }
}

type ClaudeAvailability = { state?: string; canSubmit?: boolean }
type CatalogOptions = {
  project: string
  claudeStatus: () => Promise<ClaudeAvailability>
  scripted?: boolean
  candidates?: VertexModelConfig[]
  probe?: (candidate: VertexModelConfig) => Promise<{ available: boolean; reason?: string }>
  clock?: () => number
}

export class ModelCatalog {
  private options: CatalogOptions
  private snapshot?: Promise<ModelCatalogResponse>
  private expiresAt = 0
  private auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' })
  constructor(options: CatalogOptions) { this.options = options }
  invalidate() { this.snapshot = undefined; this.expiresAt = 0 }
  list() {
    const now = (this.options.clock ?? Date.now)()
    if (!this.snapshot || now >= this.expiresAt) {
      this.expiresAt = now + 60_000
      const build = this.build()
      this.snapshot = build
      void build.catch(() => { if (this.snapshot === build) this.invalidate() })
    }
    return this.snapshot
  }
  async resolve(id: string) {
    const catalog = await this.list()
    const entry = catalog.models.find(model => model.id === id)
    if (!entry || !entry.available) throw new Problem(400, entry?.reason ? `${entry.label} no está disponible (${entry.reason}).` : 'Modelo desconocido o no disponible.')
    return entry
  }
  private async build(): Promise<ModelCatalogResponse> {
    const candidates = this.options.candidates ?? vertexModels
    const probeResults: { candidate: VertexModelConfig; available: boolean; reason?: string }[] = []
    const [claudeStatus] = await Promise.all([
      this.options.claudeStatus().catch(() => ({ state: 'disconnected', canSubmit: false })),
      (async () => {
        for (let i = 0; i < candidates.length; i += 4) {
          probeResults.push(...await Promise.all(candidates.slice(i, i + 4).map(async candidate => {
            if (this.options.scripted) return { candidate, available: false, reason: 'Modo local de pruebas' }
            const probe = this.options.probe
              ? await this.options.probe(candidate).catch(() => ({ available: false, reason: 'Probe fallida' }))
              : await probeVertexModel(this.options.project, candidate, this.auth)
            return { candidate, ...probe }
          })))
        }
        return probeResults
      })(),
    ])
    const vertexStatus = probeResults
    const claudeConnected = claudeStatus.state === 'connected' && claudeStatus.canSubmit === true
    const claudeAvailable = claudeConnected || claudeStatus.state === 'quota_exhausted' && claudeStatus.canSubmit === true
    const models: PublicModel[] = [
      { id: 'claude', label: 'Claude (tu cuenta)', provider: 'claude', available: claudeAvailable,
        ...(!claudeAvailable ? { reason: 'Conecta tu cuenta de Claude Code.' } : {}) },
      ...vertexStatus.map(({ candidate, available, reason }) => ({
        id: candidate.id, label: candidate.label, provider: 'vertex' as const, available, ...(reason ? { reason } : {}),
      })),
      ...(this.options.scripted ? [{ id: 'scripted', label: 'Proveedor de pruebas', provider: 'vertex' as const, available: true }] : []),
    ]
    return { default: this.options.scripted ? 'scripted' : claudeConnected ? 'claude' : 'gemini-2.5-flash', models }
  }
}
