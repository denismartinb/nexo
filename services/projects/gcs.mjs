import { GoogleAuth } from 'google-auth-library'

const root = 'https://storage.googleapis.com'

export class GcsObjects {
  constructor(bucket, auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' })) {
    if (!/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(bucket)) throw new Error('Bucket de proyectos no válido')
    this.bucket = bucket
    this.auth = auth
  }

  async call(path, options) {
    try {
      return await this.auth.request({ url: root + path, timeout: 30_000, retry: false, ...options })
    } catch (error) {
      const status = error.response?.status
      if (status === 404 || status === 412) return { status }
      throw new Error('GCS no pudo completar la operación.')
    }
  }

  object(name) { return '/storage/v1/b/' + this.bucket + '/o/' + encodeURIComponent(name) }

  async read(name, generation) {
    const query = new URLSearchParams({ alt: 'media' })
    if (generation) query.set('ifGenerationMatch', generation)
    const response = await this.call(this.object(name) + '?' + query, { responseType: 'arraybuffer' })
    if (response.status !== 404 && response.status !== 412) return Buffer.from(response.data)
  }

  async put(name, bytes) {
    const query = new URLSearchParams({ name, uploadType: 'media', ifGenerationMatch: '0' })
    const result = await this.call('/upload/storage/v1/b/' + this.bucket + '/o?' + query,
      { method: 'POST', data: bytes, headers: { 'Content-Type': 'application/octet-stream' } })
    if (result.status === 412) {
      const existing = await this.read(name)
      if (!existing?.equals(bytes)) throw new Error('El objeto inmutable ya existe con otro contenido.')
    }
  }

  async *list(prefix) {
    let pageToken
    do {
      const query = new URLSearchParams({ prefix, fields: 'nextPageToken,items(name,size,generation)' })
      if (pageToken) query.set('pageToken', pageToken)
      const { data } = await this.call('/storage/v1/b/' + this.bucket + '/o?' + query, {})
      yield* data.items ?? []
      pageToken = data.nextPageToken
    } while (pageToken)
  }

  async remove(prefix) {
    for await (const entry of this.list(prefix)) {
      await this.call(this.object(entry.name) + '?ifGenerationMatch=' + encodeURIComponent(entry.generation), { method: 'DELETE' })
    }
  }
}
