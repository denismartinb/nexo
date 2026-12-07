import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'
import { traceHeaders } from './observability.ts'

export type WebSearchSource = { title: string; url: string; domain?: string; citedText?: string[] }
export type WebSearchResult = {
  summary: string
  queries: string[]
  sources: WebSearchSource[]
  searchedAt: string
}
export interface WebSearcher {
  search(query: string, signal?: AbortSignal): Promise<WebSearchResult>
}

const groundingResponse = z.object({
  candidates: z.array(z.object({
    content: z.object({ parts: z.array(z.object({ text: z.string().optional() })).optional() }).optional(),
    groundingMetadata: z.object({
      webSearchQueries: z.array(z.string()).optional(),
      groundingChunks: z.array(z.object({
        web: z.object({
          uri: z.string().optional(),
          title: z.string().optional(),
          domain: z.string().optional(),
        }).optional(),
      })).optional(),
      groundingSupports: z.array(z.object({
        segment: z.object({ text: z.string().optional() }).optional(),
        groundingChunkIndices: z.array(z.number().int()).optional(),
      })).optional(),
    }).optional(),
  })).optional(),
})

function safeHttpsUrl(value: string | undefined) {
  if (!value) return undefined
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' && parsed.hostname ? parsed.href : undefined
  } catch { return undefined }
}

async function resolveRedirectUrl(url: string, signal?: AbortSignal): Promise<string> {
  try {
    const parsed = new URL(url)
    if (parsed.hostname !== 'vertexaisearch.cloud.google.com') return url
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 3000)
    const onAbort = () => controller.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const response = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: controller.signal })
      const location = response.headers.get('location')
      return safeHttpsUrl(location ?? undefined) ?? url
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  } catch { return url }
}

export function formatWebSearchContext(result: WebSearchResult) {
  const sources = result.sources.map((source, index) =>
    `${index + 1}. [${source.title}](${source.url})`).join('\n')
  return [
    `Búsqueda web verificada (${result.searchedAt}).`,
    `Consultas ejecutadas: ${result.queries.join(' | ')}`,
    'Resumen grounded de resultados:',
    result.summary,
    'Fuentes HTTPS verificadas (usa estas URLs exactas al citar):',
    sources,
  ].join('\n')
}

export class VertexWebSearch implements WebSearcher {
  private project: string
  private auth: GoogleAuth
  private clock: () => number
  private resolveRedirects: boolean
  constructor({
    project,
    auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' }),
    clock = Date.now,
    resolveRedirects = true,
  }: { project: string; auth?: GoogleAuth; clock?: () => number; resolveRedirects?: boolean }) {
    this.project = project
    this.auth = auth
    this.clock = clock
    this.resolveRedirects = resolveRedirects
  }

  async search(query: string, signal?: AbortSignal): Promise<WebSearchResult> {
    const trimmed = query.trim().slice(0, 600)
    if (!trimmed) throw new Error('Consulta de búsqueda vacía.')
    const today = new Date(this.clock()).toISOString().slice(0, 10)
    let lastError: unknown
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const client = await this.auth.getClient()
        const { data } = await client.request({
          url: `https://aiplatform.googleapis.com/v1/projects/${this.project}/locations/global/publishers/google/models/gemini-2.5-flash:generateContent`,
          method: 'POST',
          headers: traceHeaders(),
          timeout: 45_000,
          retry: false,
          signal,
          data: {
            contents: [{
              role: 'user',
              parts: [{
                text: `Fecha actual: ${today}. Busca ahora en Google información actualizada y verificable para esta solicitud. Incluye fechas concretas, hechos relevantes y fuentes. Solicitud: ${trimmed}`,
              }],
            }],
            tools: [{ googleSearch: {} }],
            generationConfig: { maxOutputTokens: 2048, temperature: 0, thinkingConfig: { thinkingBudget: 0 } },
          },
        })
        const parsed = groundingResponse.parse(data)
        const candidate = parsed.candidates?.[0]
        const queries = (candidate?.groundingMetadata?.webSearchQueries ?? []).map(item => item.trim()).filter(Boolean)
        const rawSources: WebSearchSource[] = []
        const metadata = candidate?.groundingMetadata
        for (const [index, chunk] of (metadata?.groundingChunks ?? []).entries()) {
          const url = safeHttpsUrl(chunk.web?.uri)
          if (!url) continue
          const citedText = metadata?.groundingSupports?.flatMap(support => support.groundingChunkIndices?.includes(index) && support.segment?.text
            ? [support.segment.text] : []) ?? []
          const existing = rawSources.find(source => source.url === url)
          if (existing) {
            if (citedText.length) (existing.citedText ??= []).push(...citedText)
            continue
          }
          if (rawSources.length >= 8) continue
          rawSources.push({
            title: (chunk.web?.title || chunk.web?.domain || new URL(url).hostname).trim().slice(0, 160),
            url,
            ...(chunk.web?.domain ? { domain: chunk.web.domain } : {}),
            ...(citedText.length ? { citedText } : {}),
          })
        }
        const summary = (candidate?.content?.parts ?? []).map(part => part.text ?? '').join('').trim()
        if (!queries.length || !rawSources.length || !summary) {
          throw new Error('La búsqueda web no devolvió fuentes verificables.')
        }
        const sources = this.resolveRedirects
          ? await Promise.all(rawSources.map(async source => ({ ...source, url: await resolveRedirectUrl(source.url, signal) })))
          : rawSources
        return { summary: summary.slice(0, 8000), queries, sources, searchedAt: today }
      } catch (error) {
        lastError = error
        if (attempt === 1 || signal?.aborted) throw error
      }
    }
    throw lastError
  }
}
