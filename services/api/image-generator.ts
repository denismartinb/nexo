import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'
import { traceHeaders } from './observability.ts'

export type GeneratedImage = {
  data: Buffer
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
  alt: string
}

export interface ImageGenerator {
  generate(prompt: string, alt: string, signal?: AbortSignal,
    references?: { mimeType: string; data: string }[]): Promise<GeneratedImage>
}

const allowedMimeTypes = new Set(['image/png', 'image/jpeg', 'image/webp'] as const)
const maxImageBytes = 10 * 1024 * 1024

const imageResponseSchema = z.object({
  candidates: z.array(z.object({
    content: z.object({
      parts: z.array(z.object({
        text: z.string().optional(),
        inlineData: z.object({
          mimeType: z.string().optional(),
          data: z.string().optional(),
        }).optional(),
      })).optional(),
    }).optional(),
  })).optional(),
})

export class VertexImageGenerator implements ImageGenerator {
  private project: string
  private auth: GoogleAuth
  private model: string
  constructor({
    project,
    model = 'gemini-2.5-flash-image',
    auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' }),
  }: { project: string; model?: string; auth?: GoogleAuth }) {
    this.project = project
    this.model = model
    this.auth = auth
  }

  async generate(prompt: string, alt: string, signal?: AbortSignal,
    references: { mimeType: string; data: string }[] = []): Promise<GeneratedImage> {
    const cleaned = prompt.trim().slice(0, 6000)
    if (!cleaned) throw new Error('Descripción de imagen vacía.')
    let lastError: unknown
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const client = await this.auth.getClient()
        const { data } = await client.request({
          url: `https://aiplatform.googleapis.com/v1/projects/${this.project}/locations/global/publishers/google/models/${this.model}:generateContent`,
          method: 'POST',
          headers: traceHeaders(),
          timeout: 60_000,
          retry: false,
          signal,
          data: {
            contents: [{ role: 'user', parts: [{ text: cleaned }, ...references.map(inlineData => ({ inlineData }))] }],
            generationConfig: { responseModalities: ['IMAGE', 'TEXT'] },
          },
        })
        const parsed = imageResponseSchema.parse(data)
        const part = parsed.candidates?.[0]?.content?.parts?.find(item => item.inlineData?.data)
        const mimeType = part?.inlineData?.mimeType as GeneratedImage['mimeType'] | undefined
        if (!part?.inlineData?.data || !mimeType || !allowedMimeTypes.has(mimeType)) {
          throw new Error('El modelo no devolvió una imagen válida.')
        }
        const buffer = Buffer.from(part.inlineData.data, 'base64')
        if (!buffer.length || buffer.length > maxImageBytes) {
          throw new Error('La imagen generada tiene un tamaño no válido.')
        }
        return { data: buffer, mimeType, alt: alt.trim().slice(0, 180) || 'Imagen generada' }
      } catch (error) {
        lastError = error
        if (attempt === 1 || signal?.aborted) throw error
      }
    }
    throw lastError
  }
}
