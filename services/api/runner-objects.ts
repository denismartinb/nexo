import { GoogleAuth } from 'google-auth-library'
import { Problem } from './mission.ts'
import { GcsSiteObjects } from './site-release.ts'
export { maxRunnerObject } from '../runner/transfer.ts'

export class RunnerObjects {
  private readonly memory = new Map<string, Buffer>()
  private readonly auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/devstorage.read_write'] })
  private readonly bucket?: string

  constructor(bucket?: string) { this.bucket = bucket }

  async eraseMission(uid: string, id: string) {
    const prefix = `users/${uid}/missions/${id}/`
    if (this.bucket) await new GcsSiteObjects(this.bucket).erasePrefix(prefix)
    else for (const path of this.memory.keys()) if (path.startsWith(prefix)) this.memory.delete(path)
  }

  async write(path: string, bytes: Buffer) {
    if (this.bucket) {
      const url = new URL('https://storage.googleapis.com/upload/storage/v1/b/' + encodeURIComponent(this.bucket) + '/o')
      url.search = new URLSearchParams({ uploadType: 'media', name: path, ifGenerationMatch: '0' }).toString()
      await this.auth.request({ method: 'POST', url: url.href, data: bytes, headers: { 'Content-Type': 'application/gzip' },
        timeout: 12_000, retry: false })
      return 'gs://' + this.bucket + '/' + path
    }
    if (this.memory.has(path)) throw new Problem(409, 'El objeto ya existe.')
    this.memory.set(path, bytes)
    return 'memory:' + path
  }

  async read(path: string) {
    if (this.bucket) {
      const response = await this.auth.request<ArrayBuffer>({
        url: 'https://storage.googleapis.com/storage/v1/b/' + encodeURIComponent(this.bucket) + '/o/' + encodeURIComponent(path) + '?alt=media',
        responseType: 'arraybuffer', timeout: 10_000, retry: false,
      })
      return Buffer.from(response.data)
    }
    const bytes = this.memory.get(path)
    if (!bytes) throw new Problem(404, 'Objeto inexistente.')
    return bytes
  }
}
