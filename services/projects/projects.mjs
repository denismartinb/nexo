import { createHash, randomUUID } from 'node:crypto'
import { validScreenshot } from './screenshot.mjs'
import { sourceZip } from './source-zip.mjs'

export class ProjectError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

export function requireValue(valid, status, message) {
  if (!valid) throw new ProjectError(status, message)
}

const identifier = /^[A-Za-z0-9_-]{1,128}$/
export const validUserId = value => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value) && value !== '.' && value !== '..'
const slugPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const gsUri = /^gs:\/\/([a-z0-9][a-z0-9._-]+)\/([^?#]+)$/
const maxSize = 50 * 1024 * 1024
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
export const validSlug = slug => typeof slug === 'string' && slugPattern.test(slug)
const validName = name => typeof name === 'string' && name.length <= 512 &&
  name.split('/').every(part => /^[A-Za-z0-9_@.-]+$/.test(part) && part !== '.' && part !== '..')

function checkId(value) {
  requireValue(typeof value === 'string' && identifier.test(value), 400, 'Identificador de proyecto no válido.')
  return value
}

function userProjects(uid) {
  requireValue(validUserId(uid), 400, 'Usuario no válido.')
  return `users/${uid}/projects`
}

export function projectKey(uid, id) { return userProjects(uid) + '/' + checkId(id) }
const versionKey = (key, version) => {
  requireValue(Number.isSafeInteger(version) && version > 0, 400, 'Versión no válida.')
  return key + '/versions/' + version
}
const objectPrefix = (key, version) => key + '/v' + version + '/'
const artifactRef = (id, version) => `/v1/projects/${id}/versions/${version}`

export class FirestoreProjects {
  constructor(firestore, usersCollection = 'users') {
    this.firestore = firestore
    const prefix = usersCollection.endsWith('users') ? usersCollection.slice(0, -5) : ''
    // P22: los datos de las apps van en su propia raíz (`nexo_appdata_v1`), con el mismo prefijo que el resto.
    const roots = { users: usersCollection, nexo_sites_v1: prefix + 'nexo_sites_v1', nexo_appdata_v1: prefix + 'nexo_appdata_v1' }
    this.path = key => {
      const [root] = key.split('/', 1)
      return Object.hasOwn(roots, root) ? roots[root] + key.slice(root.length) : key
    }
  }
  async get(key) { return (await this.firestore.doc(this.path(key)).get()).data() }
  async list(key) { return (await this.firestore.collection(this.path(key)).get()).docs.map(doc => doc.data()) }
  async transaction(work) {
    return this.firestore.runTransaction(tx => work({
      get: async key => (await tx.get(this.firestore.doc(this.path(key)))).data(),
      set: (key, value) => { tx.set(this.firestore.doc(this.path(key)), value) },
      delete: key => { tx.delete(this.firestore.doc(this.path(key))) },
    }))
  }
  /** Borra un documento y todo lo que cuelga de él (P22: datos de una app o de una persona). */
  async removeTree(key) { await this.firestore.recursiveDelete(this.firestore.doc(this.path(key))) }
}

export class RunnerUploads {
  constructor({ objects, allowedPrefix }) { this.objects = objects; this.allowedPrefix = allowedPrefix }
  async read(input) {
    const match = typeof input.uri === 'string' ? gsUri.exec(input.uri) : null
    const allowed = await this.allowedPrefix(input)
    requireValue(match?.[1] === this.objects.bucket && allowed, 403, 'La salida no pertenece a esta misión.')
    const prefix = match[2].replace(/\/$/, '') + '/'
    requireValue(allowed.endsWith('/') && prefix.startsWith(allowed) &&
      validName(prefix.slice(0, -1)), 403, 'La salida no pertenece a esta misión.')
    const files = new Map(), sourceFiles = new Map()
    let screenshot, size = 0, metadataSize = 0
    for await (const object of this.objects.list(prefix)) {
      const name = object.name.slice(prefix.length)
      if (name !== 'screenshot.png' && !name.startsWith('source/') && !name.startsWith('dist/')) continue
      const bytes = Number(object.size)
      size += bytes
      requireValue(Number.isSafeInteger(bytes) && bytes >= 0 && size <= maxSize, 413, 'El proyecto supera los 50 MB.')
      metadataSize += name.length + 128
      requireValue(metadataSize < 440_000 && validName(name), 400, 'Demasiados archivos o nombre no válido.')
      const body = await this.objects.read(object.name, object.generation)
      requireValue(body?.length === bytes, 409, 'La salida cambió durante la lectura.')
      if (name.startsWith('source/')) sourceFiles.set(name.slice(7), body)
      else if (name === 'screenshot.png') screenshot = body
      else files.set(name.slice(5), body)
    }
    requireValue(files.has('index.html') && sourceFiles.size, 400, 'La salida debe incluir dist/index.html y source/.')
    if (screenshot) requireValue(validScreenshot(screenshot), 400, 'La captura PNG no es válida.')
    return { files, sourceFiles, screenshot }
  }
}

export class Projects {
  constructor({ db, objects, uploads, appendArtifact, digestDelivery, now = Date.now }) {
    Object.assign(this, { db, objects, uploads, appendArtifact, digestDelivery, now })
  }

  async create(uid, { id, title, missionId, launchSeq }) {
    const key = projectKey(uid, id)
    requireValue(typeof title === 'string' && title.trim() && title.length <= 200, 400, 'Título de proyecto no válido.')
    return this.db.transaction(async tx => {
      const [existing, mission] = await Promise.all([tx.get(key),
        launchSeq === undefined ? undefined : tx.get('users/' + uid + '/missions/' + missionId)])
      requireValue(launchSeq === undefined || mission?.launchSeq === launchSeq && mission.state === 'running', 409, 'Ejecución no vigente.')
      if (existing) return existing
      const project = { id, uid, title: title.trim(), latest: 0, next: 1, updatedAt: this.now(), public: null }
      tx.set(key, project)
      return project
    })
  }

  async list(uid) {
    return (await this.db.list(userProjects(uid)))
      .map(({ id, title, latest, updatedAt, public: publication }) => ({ id, title, latest, updatedAt, public: publication }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async detail(uid, id) {
    const key = projectKey(uid, id)
    const project = await this.db.get(key)
    requireValue(project, 404, 'Proyecto no encontrado.')
    const versions = (await this.db.list(key + '/versions')).filter(item => item.ready)
      .map(({ version, digest, at }) => ({ version, digest, at })).sort((a, b) => b.version - a.version)
    return { id, title: project.title, versions, public: project.public }
  }

  async ingest({ uid, projectId: id, missionId, uri, artifactId, launchSeq, manifestDigest }) {
    checkId(missionId)
    checkId(artifactId)
    const key = projectKey(uid, id)
    const replayKey = key + '/uploads/' + sha256(JSON.stringify([missionId, artifactId]))
    const build = await this.uploads.read({ uid, missionId, artifactId, uri })
    const files = Object.fromEntries([...build.files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([name, bytes]) => [name, sha256(bytes)]))
    const sourceFiles = Object.fromEntries([...build.sourceFiles].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([name, bytes]) => [name, sha256(bytes)]))
    const zip = sourceZip(build.sourceFiles)
    const source = sha256(zip)
    const screenshot = build.screenshot ? sha256(build.screenshot) : null
    const digest = sha256(JSON.stringify({ files, source, screenshot }))
    const deliveryIntegrityChecked = manifestDigest !== undefined
    if (deliveryIntegrityChecked) {
      requireValue(build.screenshot && manifestDigest === this.digestDelivery?.(new Map([
        ...Array.from(build.files, ([name, bytes]) => ['dist/' + name, bytes]),
        ...Array.from(build.sourceFiles, ([name, bytes]) => ['source/' + name, bytes]),
        ['screenshot.png', build.screenshot],
      ])), 409, 'La salida no coincide con el manifiesto de entrega.')
    }
    const reserved = await this.db.transaction(async tx => {
      const [project, replay, mission] = await Promise.all([tx.get(key), tx.get(replayKey),
        launchSeq === undefined ? undefined : tx.get('users/' + uid + '/missions/' + missionId)])
      requireValue(launchSeq === undefined || mission?.launchSeq === launchSeq && mission.state === 'running', 409, 'Ejecución no vigente.')
      requireValue(project, 404, 'Proyecto no encontrado.')
      if (replay) {
        requireValue(replay.digest === digest && replay.uri === uri, 409, 'La salida ya se registró con otra huella.')
        return replay
      }
      const next = { version: project.next, title: project.title, digest, uri }
      tx.set(replayKey, next)
      tx.set(key, { ...project, next: project.next + 1 })
      return next
    })
    const { version, title } = reserved
    const prefix = objectPrefix(key, version)
    for (const [name, bytes] of build.files) await this.objects.put(prefix + 'dist/' + name, bytes)
    for (const [name, bytes] of build.sourceFiles) await this.objects.put(prefix + 'source/' + name, bytes)
    await this.objects.put(prefix + 'source.zip', zip)
    if (build.screenshot) await this.objects.put(prefix + 'screenshot.png', build.screenshot)
    const revisionKey = versionKey(key, version)
    /** @type {Omit<Extract<import('../../packages/contracts/src/events.ts').MissionEvent, { type: 'artifact.created' | 'artifact.updated' }>, 'seq' | 'at'>} */
    const event = { type: version === 1 ? 'artifact.created' : 'artifact.updated', missionId, artifact: {
      id, kind: 'web', title, version, href: artifactRef(id, version), previewHref: artifactRef(id, version) + '/preview',
    } }
    await this.db.transaction(async tx => {
      const [project, previous, mission] = await Promise.all([tx.get(key), tx.get(revisionKey),
        launchSeq === undefined ? undefined : tx.get('users/' + uid + '/missions/' + missionId)])
      requireValue(launchSeq === undefined || mission?.launchSeq === launchSeq && mission.state === 'running', 409, 'Ejecución no vigente.')
      if (launchSeq !== undefined) await this.appendArtifact({ uid, dedupeKey: replayKey, event, launchSeq, transaction: tx })
      if (previous) {
        if (deliveryIntegrityChecked && !previous.deliveryIntegrityChecked) tx.set(revisionKey, { ...previous, deliveryIntegrityChecked })
        return
      }
      tx.set(revisionKey, { version, digest, files, sourceFiles, source, screenshot, deliveryIntegrityChecked, at: this.now(), ready: true })
      tx.set(key, { ...project, latest: Math.max(project.latest, version), updatedAt: this.now() })
    })
    if (launchSeq === undefined) await this.appendArtifact({ uid, dedupeKey: replayKey, event })
    return event.artifact
  }

  async version(uid, id, version) {
    const result = await this.db.get(versionKey(projectKey(uid, id), version))
    requireValue(result?.ready, 404, 'Versión no encontrada.')
    return result
  }

  async file(uid, id, version, type, name) {
    const item = await this.version(uid, id, version)
    if (type === 'dist') {
      requireValue(Object.hasOwn(item.files, name), 404, 'Archivo no encontrado.')
      return this.distFile(uid, id, version, name, item.files[name])
    }
    const digest = type === 'source.zip' ? item.source : item.screenshot
    requireValue(digest, 404, 'Archivo no encontrado.')
    return this.verifiedFile(uid, id, version, type, digest)
  }

  async distFile(uid, id, version, name, digest) {
    return this.verifiedFile(uid, id, version, 'dist/' + name, digest)
  }

  async verifiedFile(uid, id, version, path, digest) {
    const key = objectPrefix(projectKey(uid, id), version) + path
    const body = await this.objects.read(key)
    requireValue(body && sha256(body) === digest, 502, 'El archivo no coincide con la versión.')
    return body
  }

  async checkout(uid, id, version, write) {
    const key = projectKey(uid, id)
    const project = await this.db.get(key)
    requireValue(project, 404, 'Proyecto no encontrado.')
    const build = await this.version(uid, id, version ?? project.latest)
    for (const [name, digest] of Object.entries(build.sourceFiles)) {
      const bytes = await this.objects.read(objectPrefix(key, build.version) + 'source/' + name)
      requireValue(bytes && sha256(bytes) === digest, 502, 'Un archivo fuente no coincide con la versión.')
      await write(name, bytes)
    }
    return build.version
  }
}

export const newId = randomUUID
