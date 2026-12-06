import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { CollectionReference, Firestore } from '@google-cloud/firestore'
import { appendMissionEvent } from '../../../packages/contracts/src/mission-events.ts'
import { deliverablesPath, type DeliverableRef } from '../../../apps/web/src/deliverable-contract.ts'
import { exportTypes, formats } from './convert.ts'

export class ArtifactError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}
export const missing = () => new ArtifactError(404, 'Entregable inexistente.')
const validId = (id: string) => /^[a-zA-Z0-9_-]{1,128}$/.test(id)
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
type Scope = { uid: string; missionId: string; launchSeq?: number }
export type Version = DeliverableRef & { uri: string; createdAt: number }
type Share = Scope & { id: string; version: number }

export class FirestoreDeliverables {
  private db: Firestore
  private users: CollectionReference
  private shares: CollectionReference

  constructor(db: Firestore, { usersCollection, shareCollection }: { usersCollection: string; shareCollection: string }) {
    if (!usersCollection || !shareCollection) throw new Error('Faltan las colecciones de entregables.')
    this.db = db
    this.users = db.collection(usersCollection)
    this.shares = db.collection(shareCollection)
  }

  private mission({ uid, missionId }: Scope) {
    if (!validId(uid) || !validId(missionId)) throw missing()
    return this.users.doc(uid).collection('missions').doc(missionId)
  }

  private artifact(scope: Scope, id: string) {
    if (!validId(id)) throw missing()
    return this.mission(scope).collection('artifacts').doc(id)
  }

  async assertOwner(scope: Scope) {
    const root = (await this.mission(scope).get()).data()
    if (!root || scope.launchSeq !== undefined && root.launchSeq !== scope.launchSeq) throw missing()
  }

  async commit(scope: Scope, input: Pick<Version, 'id' | 'kind' | 'title' | 'uri'>, previousVersion?: number) {
    const mission = this.mission(scope), artifact = this.artifact(scope, input.id)
    return this.db.runTransaction(async tx => {
      const root = (await tx.get(mission)).data(), old = (await tx.get(artifact)).data() as Version | undefined
      if (!root || scope.launchSeq !== undefined && (root.launchSeq !== scope.launchSeq || (root.state !== undefined && root.state !== 'running'))) throw missing()
      if (old?.version !== previousVersion || old && old.kind !== input.kind)
        throw new ArtifactError(409, 'El entregable cambió. Abre su última versión e inténtalo de nuevo.')
      const version = (old?.version ?? 0) + 1
      const href = `${deliverablesPath(scope.missionId)}/${input.id}`
      const { uri, ...metadata } = input
      const ref: DeliverableRef = { ...metadata, version, href }
      const at = Date.now()
      const stored: Version = { ...ref, uri, createdAt: at }
      await appendMissionEvent({
        get: async path => (await tx.get(this.db.doc(path))).data(),
        set: (path, data) => { tx.set(this.db.doc(path), data) },
      }, mission.path, root, { type: old ? 'artifact.updated' : 'artifact.created', missionId: scope.missionId, artifact: ref }, () => {
        throw new ArtifactError(409, 'El contador de eventos no está sincronizado.')
      }, at)
      tx.create(artifact.collection('versions').doc(String(version)), stored)
      tx.set(artifact, stored)
      return ref
    })
  }

  async list(scope: Scope) {
    await this.assertOwner(scope)
    const snapshots = await this.mission(scope).collection('artifacts').orderBy('createdAt', 'desc').limit(100).get()
    return snapshots.docs.flatMap(doc => {
      const value = doc.data() as Version
      return isDeliverable(value) ? [artifactRef(value)] : []
    })
  }

  async versions(scope: Scope, id: string) {
    await this.assertOwner(scope)
    const snapshots = await this.artifact(scope, id).collection('versions').orderBy('version', 'desc').get()
    if (snapshots.empty) throw missing()
    const versions = snapshots.docs.flatMap(doc => {
      const value = doc.data() as Version
      return isDeliverable(value) ? [artifactRef(value)] : []
    })
    if (!versions.length) throw missing()
    return versions
  }

  async read(scope: Scope, id: string, version?: number): Promise<Version> {
    await this.assertOwner(scope)
    const artifact = this.artifact(scope, id)
    const value = (await (version === undefined ? artifact : artifact.collection('versions').doc(String(version))).get()).data() as Version | undefined
    if (!isDeliverable(value)) throw missing()
    return value
  }

  async share(scope: Scope, id: string, version: number) {
    await this.read(scope, id, version)
    const token = randomBytes(32).toString('base64url')
    await this.shares.doc(digest(token)).create({ ...scope, id, version, createdAt: Date.now() })
    return token
  }

  async readShared(token: string) {
    if (!/^[a-zA-Z0-9_-]{43}$/.test(token)) throw missing()
    const shared = (await this.shares.doc(digest(token)).get()).data() as Share | undefined
    if (!shared) throw missing()
    return this.read(shared, shared.id, shared.version)
  }
}

export const artifactRef = ({ id, kind, title, version, href }: Version): DeliverableRef => ({ id, kind, title, version, href })
const isDeliverable = (value?: Version): value is Version =>
  !!value && Object.hasOwn(formats, value.kind) && typeof value.uri === 'string'

export function gcsDeliverables(bucket: string, accessToken: () => Promise<string | null>) {
  if (!/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(bucket)) throw new Error('Bucket de entregables no válido.')
  function prefix(uri: string) {
    const match = /^gs:\/\/([^/]+)\/([a-zA-Z0-9_./-]+)$/.exec(uri)
    const key = match?.[2].replace(/\/$/, '')
    if (match?.[1] !== bucket || !key || key.split('/').some(segment => !segment || segment === '.' || segment === '..')) throw new Error('Ubicación de entregable no válida.')
    return key
  }
  return {
    prefix,
    async upload(dir: string) {
      const artifactId = randomUUID(), key = 'entregables/' + artifactId
      const files = await readdir(dir)
      const token = await accessToken()
      if (!token) throw new Error('No hay identidad para guardar los entregables.')
      await Promise.all(files.map(async file => {
        const format = /^content\.([a-z]+)$/.exec(file)?.[1]
        if (!format || !Object.hasOwn(exportTypes, format)) throw new Error('Archivo de entregable no válido.')
        const query = new URLSearchParams({ uploadType: 'media', name: key + '/' + file, ifGenerationMatch: '0' })
        const response = await fetch(`https://storage.googleapis.com/upload/storage/v1/b/${bucket}/o?${query}`, {
          method: 'POST', body: await readFile(join(dir, file)),
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': exportTypes[format as keyof typeof exportTypes] },
          redirect: 'error', signal: AbortSignal.timeout(30_000),
        })
        if (!response.ok) throw new ArtifactError(502, 'No se pudo guardar el archivo.')
      }))
      return { artifactId, uri: `gs://${bucket}/${key}` }
    },
    async read(uri: string, format: string): Promise<ArrayBuffer> {
      const key = prefix(uri) + '/content.' + format
      const token = await accessToken()
      if (!token) throw new Error('No hay identidad para abrir los entregables.')
      const response = await fetch(`https://storage.googleapis.com/storage/v1/b/${bucket}/o/${encodeURIComponent(key)}?alt=media`,
        { headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(15_000) })
      if (!response.ok) throw new ArtifactError(502, 'No se pudo abrir el archivo.')
      return response.arrayBuffer()
    },
  }
}
