import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'
import { Canvases, htmlDigest, previewHtml } from './canvas.ts'
import { Problem } from './mission.ts'
import { assertPublishable } from './publication-policy.ts'

const digest = z.string().regex(/^[a-f0-9]{64}$/)
export const releaseInput = z.object({
  mission: digest,
  version: z.coerce.number().int().positive(),
  bucket: z.string().regex(/^nexo-sites-[a-z0-9-]{1,48}$/),
  sha256: digest,
  previousGeneration: z.string().regex(/^(0|[1-9][0-9]{0,19})$/),
}).strict()
type Input = z.infer<typeof releaseInput>
type Objects = {
  put(name: string, data: string, contentType: string, generation: string): Promise<string>
  putBuffer?(name: string, data: Buffer, contentType: string, generation: string): Promise<string>
  read(name: string): Promise<string>
  readBuffer?(name: string): Promise<Buffer>
}
const root = 'https://storage.googleapis.com'
export class GcsSiteObjects implements Objects {
  private auth: GoogleAuth
  private bucket: string
  constructor(bucket: string, auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/devstorage.read_write' })) {
    this.bucket = z.string().regex(/^nexo-(?:sites|artifacts|agente-artifacts|agente-captures|agente-browser)-[a-z0-9-]{1,48}$/).parse(bucket)
    this.auth = auth
  }

  async put(name: string, data: string, contentType: string, generation: string) {
    return this.putBuffer(name, Buffer.from(data), contentType, generation)
  }

  async putBuffer(name: string, data: Buffer, contentType: string, generation: string) {
    const url = new URL('/upload/storage/v1/b/' + this.bucket + '/o', root)
    url.search = new URLSearchParams({ uploadType: 'media', name, ifGenerationMatch: generation }).toString()
    try {
      const response = await this.auth.request({ url: url.href, method: 'POST', data,
        headers: { 'Content-Type': contentType }, timeout: 15_000, retry: false })
      return z.object({ generation: z.string().regex(/^[1-9][0-9]*$/) }).parse(response.data).generation
    } catch (error) {
      if ((error as { response?: { status?: number } }).response?.status === 412) {
        throw new Problem(409, 'La generación de GCS cambió.')
      }
      throw new Error('GCS no confirmó la escritura. Consulta la generación activa antes de reintentar.')
    }
  }

  async read(name: string, generation?: string) {
    const url = new URL('/storage/v1/b/' + this.bucket + '/o/' + encodeURIComponent(name) + '?alt=media', root)
    if (generation) url.searchParams.set('generation', generation)
    const response = await this.auth.request<string>({ url: url.href, responseType: 'text', timeout: 15_000, retry: false })
    return response.data
  }

  async readBuffer(name: string, generation?: string) {
    const url = new URL('/storage/v1/b/' + this.bucket + '/o/' + encodeURIComponent(name) + '?alt=media', root)
    if (generation) url.searchParams.set('generation', generation)
    const response = await this.auth.request<ArrayBuffer>({ url: url.href, responseType: 'arraybuffer', timeout: 15_000, retry: false })
    return Buffer.from(response.data)
  }
  async listVersions(prefix: string) {
    const schema = z.object({ nextPageToken: z.string().optional(),
      items: z.array(z.object({ name: z.string(), generation: z.string() })).default([]) })
    const items: { name: string; generation: string }[] = []
    let pageToken: string | undefined
    do {
      const url = new URL('/storage/v1/b/' + this.bucket + '/o', root)
      url.search = new URLSearchParams({ prefix, versions: 'true', ...(pageToken ? { pageToken } : {}) }).toString()
      const page = schema.parse((await this.auth.request({ url: url.href, timeout: 15_000, retry: false })).data)
      items.push(...page.items.filter(item => item.name.startsWith(prefix)))
      pageToken = page.nextPageToken
    } while (pageToken)
    return items
  }
  async erasePrefix(prefix: string) {
    await this.eraseVersions(await this.listVersions(prefix))
  }

  async eraseObject(name: string) {
    const versions = await this.listVersions(name).catch(error => {
      if (error.response?.status === 404) return []
      throw error
    })
    await this.eraseVersions(versions.filter(item => item.name === name))
  }

  private async eraseVersions(versions: Awaited<ReturnType<GcsSiteObjects['listVersions']>>) {
    for (const { name, generation } of versions) {
      const url = new URL('/storage/v1/b/' + this.bucket + '/o/' + encodeURIComponent(name), root)
      url.search = new URLSearchParams({ generation, ifGenerationMatch: generation }).toString()
      await this.auth.request({ url: url.href, method: 'DELETE', timeout: 15_000, retry: false }).catch(error => {
        if (error.response?.status !== 404) throw error
      })
    }
  }
}

export async function releaseSite(enabled: boolean, request: Input, canvases: Pick<Canvases, 'read'>, open: (bucket: string) => Objects) {
  if (!enabled) throw new Problem(403, 'La publicación privada de sitios está desactivada.')
  const { mission, version, bucket, sha256, previousGeneration } = releaseInput.parse(request)
  const canvas = await canvases.read(mission)
  const revision = canvas.revisions.find(item => item.version === version)
  const approval = canvas.approvals.findLast(item => item.version === version && item.digest === revision?.digest &&
    item.destination === 'private' && item.result === 'approve')
  if (!revision || revision.htmlDigest !== sha256 || revision.checkedAt === undefined || !approval) {
    throw new Problem(409, 'La versión debe estar verificada y haber sido aprobada en el Lienzo.')
  }
  const html = previewHtml(revision)
  if (htmlDigest(html) !== sha256) throw new Problem(409, 'El HTML no coincide con el digest confirmado.')
  assertPublishable(html)
  const objects = open(bucket)
  const artifact = `sites/${mission}/revisions/${sha256}.html`
  try { await objects.put(artifact, html, 'text/html; charset=utf-8', '0') }
  catch (error) {
    if (!(error instanceof Problem && error.status === 409)) throw error
    if (htmlDigest(await objects.read(artifact)) !== sha256) throw new Problem(409, 'El artefacto existente no coincide.')
  }
  const active = `sites/${mission}/active.json`
  const generation = await objects.put(active, JSON.stringify({ version, sha256, artifact }), 'application/json', previousGeneration)
  return { generation, uri: `gs://${bucket}/${active}`, approvedBy: approval.approvedBy }
}
