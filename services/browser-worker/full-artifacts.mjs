import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { GoogleAuth } from 'google-auth-library'
import { BrowserStageError } from './network.mjs'

const storage = 'https://storage.googleapis.com'
const kms = 'https://cloudkms.googleapis.com/v1/'
const encode = encodeURIComponent
const digest = data => createHash('sha256').update(data).digest('hex')
const browserKeyId = digest => 'browser-' + Buffer.from(digest, 'hex').toString('base64url')

export class BrowserArtifacts {
  constructor({ bucket, ring, auth }) {
    const projectId = typeof ring === 'string' && /^projects\/([a-z0-9-]+)\//.exec(ring)?.[1]
    if (!projectId) throw new Error('Llavero KMS sin proyecto válido.')
    auth ??= new GoogleAuth({ projectId, scopes: 'https://www.googleapis.com/auth/cloud-platform' })
    Object.assign(this, { bucket, ring, auth })
  }
  async request(url, options = {}) {
    let client
    try {
      client = await this.auth.getClient()
    } catch (error) {
      throw new BrowserStageError('preflight', error, 'auth_init')
    }
    try {
      await client.getAccessToken()
    } catch (error) {
      throw new BrowserStageError('preflight', error, 'sts')
    }
    return client.request({ url, timeout: 6500, retry: false, ...options }).catch(error => {
      const status = error.response?.status
      throw Object.assign(new Error('No se pudo acceder al almacenamiento del navegador.', { cause: error }), { status })
    })
  }
  objectKey(user) { return 'users/' + digest(user) + '/browser/profile-v1.enc' }
  objectUrl(name) { return storage + '/storage/v1/b/' + encode(this.bucket) + '/o/' + encode(name) + '?alt=media' }
  async put(name, data, contentType, generation) {
    const params = new URLSearchParams({ uploadType: 'media', name })
    if (generation !== undefined) params.set('ifGenerationMatch', generation)
    return this.request(storage + '/upload/storage/v1/b/' + encode(this.bucket) + '/o?' + params,
      { method: 'POST', data, headers: { 'Content-Type': contentType } })
  }
  async wrap(user, data) {
    const id = browserKeyId(digest(user))
    const key = this.ring + '/cryptoKeys/' + id
    const encrypt = () => this.request(kms + key + ':encrypt', { method: 'POST', data: { plaintext: data.toString('base64') } })
    try { return (await encrypt()).data.ciphertext }
    catch (error) {
      if (error.status === 404) {
        await this.request(kms + this.ring + '/cryptoKeys?cryptoKeyId=' + id,
          { method: 'POST', data: { purpose: 'ENCRYPT_DECRYPT' } }).catch(conflict => { if (conflict.status !== 409) throw conflict })
      } else if (error.status === 400 && this.generation === '0') {
        const { data: keyInfo } = await this.request(kms + key)
        if (!['DESTROY_SCHEDULED', 'DESTROYED'].includes(keyInfo.primary?.state)) throw error
        const versions = key + '/cryptoKeyVersions'
        const { data: version } = await this.request(kms + versions, { method: 'POST', data: {} })
        const versionId = version.name?.slice(versions.length + 1)
        if (!versionId || !/^[1-9][0-9]*$/.test(versionId) || version.name !== versions + '/' + versionId)
          throw Error('Versión de clave inesperada.')
        await this.request(kms + key + ':updatePrimaryVersion', { method: 'POST', data: { cryptoKeyVersionId: versionId } })
      } else throw error
      return (await encrypt()).data.ciphertext
    }
  }
  async load(user) {
    const name = this.objectKey(user)
    const object = await this.request(this.objectUrl(name)).catch(error => { if (error.status !== 404) throw error })
    if (!object) { this.generation = '0'; return }
    this.generation = object.headers.get('x-goog-generation')
    if (!this.generation) throw Error('Versión de perfil no disponible.')
    const { key, nonce, tag, ciphertext } = object.data
    const { data } = await this.request(kms + this.ring + '/cryptoKeys/' + browserKeyId(digest(user)) + ':decrypt',
      { method: 'POST', data: { ciphertext: key } }).catch(error => { throw new BrowserStageError('read_profile', error, 'kms') })
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(data.plaintext, 'base64'), Buffer.from(nonce, 'base64'))
    decipher.setAAD(Buffer.from(name))
    decipher.setAuthTag(Buffer.from(tag, 'base64'))
    const clear = Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64')), decipher.final()])
    this.profileHash = digest(clear)
    return JSON.parse(clear.toString('utf8'))
  }
  async save(user, state) {
    const clear = Buffer.from(JSON.stringify(state))
    const hash = digest(clear)
    if (this.profileHash === hash) return
    if (clear.length > 15 * 1024 * 1024) throw Error('Perfil del navegador demasiado grande.')
    const name = this.objectKey(user)
    const key = randomBytes(32)
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    cipher.setAAD(Buffer.from(name))
    const ciphertext = Buffer.concat([cipher.update(clear), cipher.final()])
    const envelope = { key: await this.wrap(user, key), nonce: nonce.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') }
    const version = await this.put(name, JSON.stringify(envelope), 'application/json', this.generation)
    this.generation = version.data.generation
    this.profileHash = hash
  }
  async frame(id, user, jpeg) {
    const name = 'users/' + digest(user) + '/browser/frames/' + id + '/' + randomUUID() + '.jpg'
    await this.put(name, jpeg, 'image/jpeg', '0')
    return 'gs://' + this.bucket + '/' + name
  }
}
