import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'

export const firebaseSite = z.string().regex(/^nexo-sites-[a-z0-9](?:[a-z0-9-]{0,17}[a-z0-9])?$/)
const versionId = z.string().regex(/^[a-zA-Z0-9_-]{1,120}$/)
const root = 'https://firebasehosting.googleapis.com/v1beta1/'
const uploadRoot = 'https://upload-firebasehosting.googleapis.com/upload/'
type Request = { url: string; method: 'POST' | 'PATCH'; data: unknown; timeout: number; retry: false; headers?: Record<string, string>; maxRedirects: number }
type Client = { request(options: Request): Promise<{ data: unknown }> }

export class FirebaseHosting {
  private site: string
  private auth: Client
  constructor(site: string, auth: Client = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' })) {
    this.site = 'sites/' + firebaseSite.parse(site)
    this.auth = auth
  }

  private async request(url: string, data: unknown, method: Request['method'] = 'POST', headers?: Request['headers']) {
    return (await this.auth.request({ url, data, method, headers, timeout: 20_000, retry: false, maxRedirects: 0 })).data
  }

  async publish(html: string) {
    const name = z.object({ name: z.string() }).parse(await this.request(root + this.site + '/versions', {})).name
    const prefix = this.site + '/versions/'
    if (!name.startsWith(prefix)) throw Error('Firebase devolvió una versión de otro sitio.')
    const version = versionId.parse(name.slice(prefix.length))
    const compressed = gzipSync(html)
    const hash = createHash('sha256').update(compressed).digest('hex')
    const upload = z.object({ uploadUrl: z.string().optional(), uploadRequiredHashes: z.array(z.literal(hash)).max(1).optional() })
      .parse(await this.request(root + name + ':populateFiles', { files: { '/index.html': hash } }))
    if (upload.uploadRequiredHashes?.length) {
      const expected = uploadRoot + name + '/files'
      if (upload.uploadUrl !== expected) throw Error('Firebase devolvió una URL de carga no válida.')
      await this.request(expected + '/' + hash, compressed, 'POST', { 'Content-Type': 'application/octet-stream' })
    }
    z.object({ name: z.literal(name), status: z.literal('FINALIZED') }).parse(
      await this.request(root + name + '?updateMask=status', { status: 'FINALIZED' }, 'PATCH'))
    await this.release(version)
    return version
  }

  async rollback(version: string) { await this.release(versionId.parse(version)) }

  async withdraw() {
    const response = await this.request(root + this.site + '/releases', { type: 'SITE_DISABLE' })
    z.object({ type: z.literal('SITE_DISABLE') }).parse(response)
  }

  private async release(version: string) {
    const name = this.site + '/versions/' + version
    const response = await this.request(root + this.site + '/releases?' + new URLSearchParams({ versionName: name }), {})
    z.object({ version: z.object({ name: z.literal(name) }) }).parse(response)
  }
}
