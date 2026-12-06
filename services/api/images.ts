import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'
import { Problem } from './mission.ts'

export const imagePrompt = z.string().trim().min(1).max(900)
export const imageId = z.uuid()
const modelId = z.enum(['imagen-4.0-generate-001', 'imagen-4.0-fast-generate-001',
  'imagen-4.0-ultra-generate-001', 'imagen-3.0-generate-002'])
const imageResponse = z.object({ predictions: z.array(z.object({ bytesBase64Encoded: z.string().max(8_000_000),
  mimeType: z.literal('image/jpeg') })).length(1) })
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
    if (model && objects) this.endpoint = 'https://us-central1-aiplatform.googleapis.com/v1/projects/' + encodeURIComponent(project) +
      '/locations/us-central1/publishers/google/models/' + modelId.parse(model) + ':predict'
  }

  get available() { return !!this.endpoint }

  private key(thread: string, id: string) { return 'workspaces/images/' + imageId.parse(thread) + '/' + imageId.parse(id) + '.jpg' }

  async generate(thread: string, id: string, prompt: string) {
    if (!this.endpoint || !this.objects) throw new Problem(503, 'La generación de imágenes no está disponible.')
    const key = this.key(thread, id)
    const data = { instances: [{ prompt: imagePrompt.parse(prompt) }], parameters: { sampleCount: 1, outputOptions: { mimeType: 'image/jpeg' } } }
    const { data: result } = await this.auth.request({ url: this.endpoint, method: 'POST', data, timeout: 90_000, retry: false })
      .catch(() => { throw new Problem(502, 'Imagen no pudo generar la imagen en la región autorizada.') })
    const parsed = imageResponse.safeParse(result)
    if (!parsed.success) throw new Problem(502, 'Imagen no devolvió una imagen utilizable.')
    const bytes = Buffer.from(parsed.data.predictions[0].bytesBase64Encoded, 'base64')
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) {
      throw new Problem(502, 'Imagen no devolvió un JPEG válido.')
    }
    await this.objects.putBytes(key, bytes, 'image/jpeg', '0')
  }

  async read(thread: string, id: string) {
    if (!this.objects) throw new Problem(404, 'Imagen privada inexistente.')
    return this.objects.readBytes(this.key(thread, id))
  }
}
