import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'

export const searchInput = z.object({ query: z.string().trim().min(3).max(500) }).strict()
const responseSchema = z.object({
  candidates: z.array(z.object({
    content: z.object({ parts: z.array(z.object({ text: z.string().optional() })) }).optional(),
    groundingMetadata: z.object({
      webSearchQueries: z.array(z.string()).optional(),
      searchEntryPoint: z.object({ renderedContent: z.string() }).optional(),
      groundingChunks: z.array(z.object({ web: z.object({ uri: z.url(), title: z.string().optional() }).optional() })).optional(),
    }).optional(),
  })),
  usageMetadata: z.object({ promptTokenCount: z.number().optional(), candidatesTokenCount: z.number().optional() }).optional(),
})

export type SearchResult = {
  provider: 'google-search-vertex'; text: string;
  sources: { title: string; url: string }[];
  usage: { inputTokens: number; outputTokens: number };
  attribution?: { html: string; queries: string[] };
}

export function groundedResult(value: unknown): SearchResult {
  const response = responseSchema.parse(value)
  const candidate = response.candidates[0]
  const sources = [...new Map(candidate?.groundingMetadata?.groundingChunks?.flatMap(chunk => chunk.web && chunk.web.uri.startsWith('https://')
    ? [[chunk.web.uri, { title: chunk.web.title ?? chunk.web.uri, url: chunk.web.uri }] as const] : [])).values()]
  // No se presenta una respuesta de memoria como una búsqueda verificada.
  if (!candidate?.groundingMetadata?.webSearchQueries?.length || !sources.length) throw new Error('El proveedor no devolvió fuentes de una búsqueda real.')
  const text = candidate.content?.parts.flatMap(part => part.text ? [part.text] : []).join('\n') ?? ''
  if (!text.trim()) throw new Error('La búsqueda no devolvió extractos.')
  const attribution = candidate.groundingMetadata?.searchEntryPoint
  return { provider: 'google-search-vertex', text, sources,
    ...(attribution ? { attribution: { html: attribution.renderedContent, queries: candidate.groundingMetadata?.webSearchQueries ?? [] } } : {}),
    usage: { inputTokens: response.usageMetadata?.promptTokenCount ?? 0, outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0 } }
}

export class VertexSearch {
  private auth: GoogleAuth
  private project: string
  constructor(project: string, auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] })) {
    if (!/^[a-z][a-z0-9-]{4,62}$/.test(project)) throw new Error('Proyecto no válido.')
    this.project = project; this.auth = auth
  }
  async search(input: z.input<typeof searchInput>, signal?: AbortSignal): Promise<SearchResult> {
    const { query } = searchInput.parse(input)
    const client = await this.auth.getClient()
    const response = await client.request({
      url: `https://aiplatform.googleapis.com/v1/projects/${this.project}/locations/global/publishers/google/models/gemini-2.5-flash:generateContent`,
      method: 'POST', signal, timeout: 60_000,
      data: {
        contents: [{ role: 'user', parts: [{ text: 'Busca ahora en Google y responde brevemente con información verificable y sus fuentes. Consulta: ' + query }] }],
        tools: [{ googleSearch: {} }], generationConfig: { maxOutputTokens: 2048, temperature: 0, thinkingConfig: { thinkingBudget: 0 } },
      },
    })
    return groundedResult(response.data)
  }
}
