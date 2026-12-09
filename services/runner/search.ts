import { SEARCH_SETTINGS, SEARCH_TOOL, type ModelId } from '../../packages/contracts/src/router.ts'
import { generate } from './gemini.ts'
import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'

export const searchInput = z.object({ query: z.string().trim().min(3).max(500) }).strict()
const responseSchema = z.object({
  candidates: z.array(z.object({
    content: z.object({ parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional() })) }).optional(),
    groundingMetadata: z.object({
      webSearchQueries: z.array(z.string()).optional(),
      searchEntryPoint: z.object({ renderedContent: z.string() }).optional(),
      groundingChunks: z.array(z.object({ web: z.object({ uri: z.url(), title: z.string().optional() }).optional() })).optional(),
    }).optional(),
  })),
  usageMetadata: z.object({ promptTokenCount: z.number().optional(), candidatesTokenCount: z.number().optional(), thoughtsTokenCount: z.number().optional() }).optional(),
})

export type SearchResult = {
  provider: 'google-search-vertex'; text: string;
  sources: { title: string; url: string; redirect?: true }[];
  usage: { inputTokens: number; outputTokens: number };
  /** P09: modelo que respondió, coste con la tarifa de búsqueda y fecha usada en la consulta. */
  model?: ModelId; costCents?: number; date?: string;
  attribution?: { html: string; queries: string[] };
}

export function groundedResult(value: unknown): SearchResult {
  const response = responseSchema.parse(value)
  const candidate = response.candidates[0]
  const sources = [...new Map(candidate?.groundingMetadata?.groundingChunks?.flatMap(chunk => chunk.web && chunk.web.uri.startsWith('https://')
    ? [[chunk.web.uri, { title: chunk.web.title ?? chunk.web.uri, url: chunk.web.uri }] as const] : [])).values()]
  // No se presenta una respuesta de memoria como una búsqueda verificada.
  if (!candidate?.groundingMetadata?.webSearchQueries?.length || !sources.length) throw new Error('El proveedor no devolvió fuentes de una búsqueda real.')
  const text = candidate.content?.parts.flatMap(part => part.text && !part.thought ? [part.text] : []).join('\n') ?? ''
  if (!text.trim()) throw new Error('La búsqueda no devolvió extractos.')
  const attribution = candidate.groundingMetadata?.searchEntryPoint
  return { provider: 'google-search-vertex', text, sources,
    ...(attribution ? { attribution: { html: attribution.renderedContent, queries: candidate.groundingMetadata?.webSearchQueries ?? [] } } : {}),
    usage: { inputTokens: response.usageMetadata?.promptTokenCount ?? 0, outputTokens: (response.usageMetadata?.candidatesTokenCount ?? 0) + (response.usageMetadata?.thoughtsTokenCount ?? 0) } }
}

/** P09: los enlaces de la búsqueda con Google llegan como redirecciones de Vertex; se cambian por la URL final. */
export const REDIRECT_HOST = 'vertexaisearch.cloud.google.com'
export async function finalUrl(url: string, fetchImpl: typeof fetch = fetch): Promise<string | undefined> {
  const parsed = new URL(url)
  if (parsed.hostname !== REDIRECT_HOST) return url
  try {
    const res = await fetchImpl(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(5_000) })
    await res.body?.cancel().catch(() => {})
    const location = res.headers.get('location')
    const target = location ? new URL(location, url) : undefined
    return target?.protocol === 'https:' && target.hostname !== REDIRECT_HOST ? target.href : undefined
  } catch { return undefined }
}

export async function resolveSources(sources: SearchResult['sources'], fetchImpl?: typeof fetch) {
  const resolved = await Promise.all(sources.map(async s => {
    const url = await finalUrl(s.url, fetchImpl)
    // Sin URL final no se inventa una: se conserva la redirección y se marca para que el agente la abra con web_fetch.
    return url ? { title: s.title, url } : { title: s.title, url: s.url, redirect: true as const }
  }))
  return [...new Map(resolved.map(s => [s.url, s])).values()]
}

export function today(now = new Date()) {
  return new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now)
}

type SearchOptions = { models?: ModelId[]; now?: () => Date; fetchImpl?: typeof fetch; log?: (line: Record<string, unknown>) => void }

export class VertexSearch {
  private auth: Pick<GoogleAuth, 'getClient'>
  private project: string
  private options: SearchOptions
  constructor(project: string, auth: Pick<GoogleAuth, 'getClient'> = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] }), options: SearchOptions = {}) {
    if (!/^[a-z][a-z0-9-]{4,62}$/.test(project)) throw new Error('Proyecto no válido.')
    this.project = project; this.auth = auth; this.options = options
  }
  /**
   * P09 y prueba en dev19 (9-dic): por orden de SEARCH_TOOL (2.5 Flash y, si falla o no trae fuentes reales, Hydrogen),
   * cada uno con su esfuerzo y su plazo (SEARCH_SETTINGS), 8K de salida y la fecha de hoy. Suma de plazos < 65 s, el corte
   * del Runner. El coste incluye la tarifa de búsqueda con Google.
   */
  async search(input: z.input<typeof searchInput>, signal?: AbortSignal): Promise<SearchResult> {
    const { query } = searchInput.parse(input)
    const models = this.options.models ?? SEARCH_TOOL
    const date = today(this.options.now?.() ?? new Date())
    let lastError: unknown
    for (const model of models) {
      try {
        const settings = SEARCH_SETTINGS[model] ?? { effort: 'low' as const, timeoutMs: 20_000 }
        const r = await generate(this.auth, this.project, { model, effort: settings.effort, thread: 'busqueda', searches: 1, temperature: 0,
          maxOutputTokens: 8_192, timeoutMs: settings.timeoutMs, tools: [{ googleSearch: {} }],
          contents: [{ role: 'user', parts: [{ text: `Hoy es ${date} (hora de Madrid). Busca ahora en Google y responde con información verificable, con fechas y cifras exactas tal como aparecen, y sus fuentes. Si algo depende de fechas, usa las que pida la consulta. Consulta: ${query}` }] }] },
          signal, this.options.log)
        const result = groundedResult(r.data)
        return { ...result, sources: await resolveSources(result.sources, this.options.fetchImpl), model, costCents: r.costCents, date }
      } catch (error) {
        lastError = error
        ;(this.options.log ?? (l => console.log(JSON.stringify(l))))({ event: 'search.fallback', model, reason: error instanceof Error ? error.message.slice(0, 120) : 'error' })
      }
    }
    throw lastError instanceof Error ? lastError : new Error('La búsqueda no está disponible.')
  }
}
