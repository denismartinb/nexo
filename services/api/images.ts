import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'
import { Problem } from './mission.ts'

export const imagePrompt = z.string().trim().min(1).max(900)
export const imageId = z.uuid()
const modelId = z.literal('gemini-2.5-flash-image')
const imageResponse = z.object({
  candidates: z.array(z.object({ content: z.object({ parts: z.array(z.object({ inlineData: z.unknown().optional() })) }) })).length(1),
})
const inlineImage = z.object({ data: z.string().max(8_000_000).refine(value => value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value)),
  mimeType: z.literal('image/png') })
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex')
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex')
type Objects = { putBytes(name: string, body: Buffer, type: string, generation: string): Promise<string>; readBytes(name: string): Promise<Buffer> }
type Request = { url: string; method: 'POST'; data: unknown; timeout: number; retry: false }
type Client = { request(options: Request): Promise<{ data: unknown }> }

export class Images {
  private endpoint?: string
  private objects?: Objects
  private auth: Client
  constructor(project: string, model: string | undefined, objects?: Objects,
    auth: Client = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' })) {
    this.objects = objects
    this.auth = auth
    if (model && objects) this.endpoint = 'https://europe-west1-aiplatform.googleapis.com/v1/projects/' + encodeURIComponent(project) +
      '/locations/europe-west1/publishers/google/models/' + modelId.parse(model) + ':generateContent'
  }

  get available() { return !!this.endpoint }

  private key(thread: string, id: string) { return 'workspaces/images/' + imageId.parse(thread) + '/' + imageId.parse(id) + '.png' }

  async generate(thread: string, id: string, prompt: string) {
    if (!this.endpoint || !this.objects) throw new Problem(503, 'La generación de imágenes no está disponible.')
    const key = this.key(thread, id)
    const data = { contents: [{ role: 'user', parts: [{ text: imagePrompt.parse(prompt) }] }],
      generationConfig: { responseModalities: ['IMAGE'] } }
    const { data: result } = await this.auth.request({ url: this.endpoint, method: 'POST', data, timeout: 90_000, retry: false })
      .catch(() => { throw new Problem(502, 'Gemini no pudo generar la imagen en la región autorizada.') })
    const parsed = imageResponse.safeParse(result)
    const parts = parsed.success ? parsed.data.candidates[0].content.parts.filter(part => part.inlineData !== undefined) : []
    const image = inlineImage.safeParse(parts.length === 1 ? parts[0].inlineData : undefined)
    if (!image.success) throw new Problem(502, 'Gemini no devolvió una imagen utilizable.')
    const bytes = Buffer.from(image.data.data, 'base64')
    if (!bytes.subarray(0, pngSignature.length).equals(pngSignature) || !bytes.subarray(-pngEnd.length).equals(pngEnd)) {
      throw new Problem(502, 'Gemini no devolvió un PNG válido.')
    }
    await this.objects.putBytes(key, bytes, image.data.mimeType, '0')
  }

  async read(thread: string, id: string) {
    if (!this.objects) throw new Problem(404, 'Imagen privada inexistente.')
    return this.objects.readBytes(this.key(thread, id))
  }
}
