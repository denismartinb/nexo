import { Firestore } from '@google-cloud/firestore'
import { GoogleAuth } from 'google-auth-library'
import { createCipheriv, createDecipheriv, createHash, createPublicKey, diffieHellman, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Config } from './config.ts'
import { firestoreCollectionName } from './firestore-collections.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { Problem } from './mission.ts'
import { publicHttpsTarget } from './outbound-policy.ts'

export const credentialOrigin = z.string().max(300).transform((value, ctx) => {
  try {
    const url = publicHttpsTarget(value)
    if (url.pathname === '/' && !url.search && !url.hash) return url.origin
  } catch {}
  ctx.addIssue({ code: 'custom', message: 'Origen no válido.' })
  return z.NEVER
})
export const credentialId = z.uuid()
export const credentialValue = z.string().min(1).max(512).refine(value => !/[\u0000-\u001f\u007f]/.test(value))
export const credentialInput = z.strictObject({ label: z.string().trim().min(1).max(80), origin: credentialOrigin,
  username: credentialValue.optional(), password: credentialValue })
export const credentialEdit = credentialInput.partial().omit({ origin: true })
const credentialDestination = z.strictObject({ origin: credentialOrigin, recipientOrigin: credentialOrigin }).optional()
export const credentialResponse = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('skip') }),
  z.strictObject({ kind: z.literal('otp'), otp: z.string().regex(/^[a-z0-9]{4,32}$/i) }),
  z.strictObject({ kind: z.literal('saved'), id: credentialId, destination: credentialDestination }),
  z.strictObject({ kind: z.literal('new'), password: credentialValue, username: credentialValue.optional(),
    label: z.string().trim().min(1).max(80).optional(), destination: credentialDestination }),
])
type Input = z.infer<typeof credentialInput>
type Secret = { username?: string; password: string }
type Box = { nonce: string; ciphertext: string; tag: string }
type Entry = { id: string; origin: string; label: string; box: Box; key: string; revision: string }
type Mutation = (items: Entry[]) => Entry[]
type Storage = { read(uid: string): Promise<Entry[]>; change(uid: string, mutation: Mutation): Promise<void> }
type Wrapping = { wrap(uid: string, key: Buffer): Promise<string>; unwrap(uid: string, key: string): Promise<Buffer> }

const digest = (value: string) => createHash('sha256').update(value).digest('base64url')
const aad = (uid: string, { id, origin }: Pick<Entry, 'id' | 'origin'>) => Buffer.from(JSON.stringify([uid, id, origin]))
const unavailable = () => new Problem(503, 'El llavero no está disponible ahora.')
const missing = () => new Problem(404, 'Credencial no disponible.')

function seal(key: Buffer, data: Buffer, context: Buffer): Box {
  const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(context)
  const ciphertext = Buffer.concat([cipher.update(data), cipher.final()])
  return { nonce: nonce.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') }
}

function open(key: Buffer, box: Box, context: Buffer) {
  const cipher = createDecipheriv('aes-256-gcm', key, Buffer.from(box.nonce, 'base64'))
  cipher.setAAD(context)
  cipher.setAuthTag(Buffer.from(box.tag, 'base64'))
  return Buffer.concat([cipher.update(Buffer.from(box.ciphertext, 'base64')), cipher.final()])
}

export function sealBrowserCredential(secret: Secret | { otp: string },
  request: { id: string; origin: string; recipientOrigin?: string; publicKey: string },
  context: (string | number)[] = request.recipientOrigin
    ? [request.id, request.origin, request.recipientOrigin] : [request.id, request.origin]) {
  const { publicKey, privateKey } = generateKeyPairSync('x25519')
  const peer = createPublicKey({ key: Buffer.from(request.publicKey, 'base64url'), type: 'spki', format: 'der' })
  const key = diffieHellman({ privateKey, publicKey: peer })
  const data = Buffer.from(JSON.stringify(secret))
  try { return { ...seal(key, data, Buffer.from(JSON.stringify(context))),
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url') } }
  finally { key.fill(0); data.fill(0) }
}

function kmsWrapping(ring: string, projectId: string): Wrapping {
  const auth = new GoogleAuth({ projectId, scopes: 'https://www.googleapis.com/auth/cloud-platform' })
  const url = 'https://cloudkms.googleapis.com/v1/' + ring + '/cryptoKeys'
  const post = async <T>(address: string, data: object) => {
    const client = await auth.getClient()
    return (await client.request<T>({ url: address, method: 'POST', data, timeout: 6500, retry: false })).data
  }
  const status = (error: unknown) => (error as { response?: { status?: number } })?.response?.status
  const id = (uid: string) => 'credential-' + digest(uid)
  return {
    async wrap(uid, key) {
      const encrypt = () => post<{ ciphertext: string }>(url + '/' + id(uid) + ':encrypt', { plaintext: key.toString('base64') })
      try { return (await encrypt()).ciphertext }
      catch (error) {
        if (status(error) !== 404) throw unavailable()
        await post(url + '?cryptoKeyId=' + id(uid), { purpose: 'ENCRYPT_DECRYPT' }).catch(conflict => {
          if (status(conflict) !== 409) throw unavailable()
        })
        return (await encrypt().catch(() => { throw unavailable() })).ciphertext
      }
    },
    async unwrap(uid, key) {
      const { plaintext } = await post<{ plaintext: string }>(url + '/' + id(uid) + ':decrypt', { ciphertext: key })
        .catch(() => { throw unavailable() })
      return Buffer.from(plaintext, 'base64')
    },
  }
}

export class CredentialVault {
  private readonly storage: Storage
  private readonly wrapping: Wrapping
  constructor(storage: Storage, wrapping: Wrapping) { this.storage = storage; this.wrapping = wrapping }

  async list(uid: string, origin?: string) {
    return (await this.storage.read(uid)).filter(item => !origin || item.origin === origin)
      .map(({ id, label, origin }) => ({ id, label, origin }))
  }

  private async encrypt(uid: string, id: string, { origin, label, ...secret }: Input): Promise<Entry> {
    const key = randomBytes(32)
    try {
      const box = seal(key, Buffer.from(JSON.stringify(secret)), aad(uid, { id, origin }))
      return { id, origin, label, box, key: await this.wrapping.wrap(uid, key), revision: randomUUID() }
    } finally { key.fill(0) }
  }

  private async decrypt(uid: string, entry: Entry): Promise<Secret> {
    const key = await this.wrapping.unwrap(uid, entry.key)
    try { return JSON.parse(open(key, entry.box, aad(uid, entry)).toString('utf8')) as Secret }
    catch { throw unavailable() }
    finally { key.fill(0) }
  }

  async add(uid: string, input: Input) {
    const id = randomUUID(), entry = await this.encrypt(uid, id, input)
    await this.storage.change(uid, items => {
      if (items.length >= 25) throw new Problem(409, 'El llavero está lleno.')
      return [...items, entry]
    })
    return { id, label: entry.label, origin: entry.origin }
  }

  async edit(uid: string, id: string, input: z.infer<typeof credentialEdit>) {
    const current = (await this.storage.read(uid)).find(entry => entry.id === id)
    if (!current) throw missing()
    const label = input.label ?? current.label
    const next = input.password === undefined && input.username === undefined ? { ...current, label, revision: randomUUID() }
      : await this.encrypt(uid, id, { ...await this.decrypt(uid, current), ...input, origin: current.origin, label })
    await this.storage.change(uid, items => {
      if (!items.some(item => item.id === id && item.revision === current.revision)) throw new Problem(409, 'La credencial cambió.')
      return items.map(item => item.id === id ? next : item)
    })
    return { id, label, origin: current.origin }
  }

  async delete(uid: string, id: string) {
    await this.storage.change(uid, items => items.filter(entry => entry.id !== id))
  }

  async erase(uid: string) { await this.storage.change(uid, () => []) }

  async use(uid: string, id: string, origin: string) {
    const entry = (await this.storage.read(uid)).find(item => item.id === id && item.origin === origin)
    if (!entry) throw missing()
    return this.decrypt(uid, entry)
  }
}

export function createCredentialVault(config: Config) {
  const ring = config.env.NEXO_CREDENTIAL_KMS_RING
  if (config.memoryMode && config.localAccess && config.scriptedMode) {
    const items = new Map<string, Entry[]>(), key = randomBytes(32)
    return new CredentialVault({ async read(uid) { return items.get(uid) ?? [] }, async change(uid, change) {
      const next = change(items.get(uid) ?? [])
      if (next.length) items.set(uid, next)
      else items.delete(uid)
    } }, {
      async wrap(uid, data) { return JSON.stringify(seal(key, data, Buffer.from(uid))) },
      async unwrap(uid, data) { return open(key, JSON.parse(data) as Box, Buffer.from(uid)) },
    })
  }
  if (config.memoryMode || config.env.NEXO_COLLECTION_PREFIX !== config.env.NEXO_CREDENTIAL_COLLECTION_PREFIX ||
      !ring || !new RegExp('^projects/' + config.project + '/locations/[a-z0-9-]+/keyRings/[a-zA-Z0-9_-]+$').test(ring)) return
  const db = new Firestore({ projectId: config.project, databaseId: firestoreDatabaseId(config.env) })
  const collection = db.collection(firestoreCollectionName('userCredentials', config.env))
  const entries = (data?: FirebaseFirestore.DocumentData) => data?.items as Entry[] | undefined ?? []
  return new CredentialVault({ async read(uid) { return entries((await collection.doc(digest(uid)).get()).data()) },
    async change(uid, change) {
      const ref = collection.doc(digest(uid))
      await db.runTransaction(async tx => {
        const next = change(entries((await tx.get(ref)).data()))
        if (next.length) tx.set(ref, { items: next })
        else tx.delete(ref)
      })
    },
  }, kmsWrapping(ring, config.project))
}
