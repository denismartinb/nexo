import { Firestore } from '@google-cloud/firestore'
import { gunzipSync } from 'node:zlib'
import { z } from 'zod'
import type { RunnerLaunch } from '@nexo/contracts'
import { isProjectError, projectStorage } from '../projects/backend.mjs'
import { validScreenshot } from '../projects/screenshot.mjs'
import { formats } from '../runner/artifacts/convert.ts'
import { parseDeliverable } from '../runner/artifacts/model.ts'
import { ArtifactError, FirestoreDeliverables } from '../runner/artifacts/storage.ts'
import { artifactChunkSize, artifactDigest, maxArtifactArchive } from '../runner/transfer.ts'
import { maxCheckoutBytes, type ProjectCheckout } from '../runner/project-workspace.ts'
import type { Config } from './config.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { Problem } from './mission.ts'
import { readArtifactArchive } from './runner-archive.ts'

const kind = z.enum(['document', 'table', 'chart', 'slides'])
const title = z.string().trim().min(1).max(200)
const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
const manifest = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('web'), title, sha256 }),
  z.strictObject({ kind, sha256, id: z.string().regex(/^[\w-]{1,128}$/).optional(), version: z.number().int().positive().optional() }),
])
const invalid = () => new Problem(400, 'La entrega no coincide con su atestación.')
export async function deliveryResult<T>(action: Promise<T>) {
  try { return await action } catch (error) {
    if (error instanceof ArtifactError || isProjectError(error)) throw new Problem(error.status, error.message)
    throw error
  }
}
const internalFormats = {
  document: [...formats.document, 'html', 'json'], table: [...formats.table, 'json'],
  chart: formats.chart, slides: [...formats.slides, 'json'],
}

export async function verifiedArchive(input: Buffer) {
  const files = await readArtifactArchive(input)
  const raw = files.get('nexo-attestation.json')
  if (!raw || raw.length > 1024) throw invalid()
  files.delete('nexo-attestation.json')
  const meta = (() => { try { return manifest.parse(JSON.parse(raw.toString('utf8'))) } catch { throw invalid() } })()
  if (meta.sha256 !== artifactDigest(files)) throw invalid()
  if (meta.kind === 'web') {
    if (!files.has('dist/index.html') || ![...files.keys()].some(path => path.startsWith('source/')) ||
      !validScreenshot(files.get('screenshot.png')) ||
      ![...files.keys()].every(path => path === 'screenshot.png' || path.startsWith('dist/') || path.startsWith('source/'))) throw invalid()
  } else if (files.size !== internalFormats[meta.kind].length || !internalFormats[meta.kind].every(ext => files.has('content.' + ext)) ||
    Boolean(meta.id) !== Boolean(meta.version)) throw invalid()
  return { files, raw, meta }
}

export function runnerDelivery(config: Config) {
  const { env } = config
  if (config.memoryMode || !env.NEXO_COLLECTION_PREFIX.startsWith('agente_') ||
    !env.NEXO_RUNNER_ARTIFACT_BUCKET || !env.NEXO_PROJECT_BUILDS_BUCKET) return
  const firestore = new Firestore({ projectId: config.project, databaseId: firestoreDatabaseId(env) })
  const storage = projectStorage(env, firestore)
  const deliverables = new FirestoreDeliverables(firestore, {
    usersCollection: env.NEXO_COLLECTION_PREFIX + 'users', shareCollection: env.NEXO_COLLECTION_PREFIX + 'nexo_artifact_shares_v1',
  })
  const partName = (launch: RunnerLaunch, id: string, part: number) =>
    `users/${launch.userId}/missions/${launch.missionId}/delivery-parts/${launch.seq}/${id}/${part}`
  const maxParts = Math.ceil(maxArtifactArchive / artifactChunkSize)
  return {
    async checkout(launch: RunnerLaunch, projectId?: string): Promise<ProjectCheckout> {
      const files: NonNullable<ProjectCheckout>['files'] = []
      let bytes = 0
      const version = await storage.checkout(launch.userId, projectId ?? launch.missionId, undefined,
        async (path: string, body: Buffer) => {
          bytes += body.length
          if (bytes > maxCheckoutBytes || files.length >= 1000) throw new Problem(413, 'Las fuentes del proyecto superan el límite de edición.')
          files.push({ path, data: body.toString('base64') })
        })
      if (version === undefined) {
        if (projectId) throw new Problem(404, 'Proyecto no encontrado.')
        return null
      }
      return { version, files }
    },
    async part(launch: RunnerLaunch, id: string, part: number, bytes: Buffer) {
      if (!Number.isInteger(part) || part < 0 || part >= maxParts) throw invalid()
      const raw = (() => { try { return gunzipSync(bytes, { maxOutputLength: artifactChunkSize }) } catch { throw invalid() } })()
      if (!raw.length) throw invalid()
      await storage.write(partName(launch, id, part), raw)
    },
    async assemble(launch: RunnerLaunch, id: string, count: number) {
      if (!Number.isInteger(count) || count < 2 || count > maxParts) throw invalid()
      const parts = await Promise.all(Array.from({ length: count }, (_, part) => storage.read(partName(launch, id, part))))
      if (parts.some((part, index) => !part || part.length > artifactChunkSize ||
        index < count - 1 && part.length !== artifactChunkSize)) throw invalid()
      const archive = Buffer.concat(parts as Buffer[])
      if (archive.length > maxArtifactArchive) throw invalid()
      return archive
    },
    async receive(launch: RunnerLaunch, id: string, bytes: Buffer, projectId?: string) {
      const { userId: uid, missionId, seq: launchSeq } = launch
      const scope = { uid, missionId, launchSeq }
      const { files, raw, meta } = await verifiedArchive(bytes)
      const folder = meta.kind === 'web' ? 'project-builds' : 'deliverables'
      const prefix = `users/${uid}/missions/${missionId}/${folder}/${id}/${launchSeq}`
      const uri = `gs://${env.NEXO_RUNNER_ARTIFACT_BUCKET}/${prefix}`
      const previous = meta.kind !== 'web' && meta.id ? await deliverables.read(scope, meta.id) : undefined
      if (meta.kind !== 'web' && previous && (previous.kind !== meta.kind || previous.version !== meta.version))
        throw new Problem(409, 'El entregable cambió.')
      const draft = meta.kind === 'web' ? undefined : (() => {
        try { return parseDeliverable(meta.kind, files.get('content.json')!.toString('utf8')) } catch { throw invalid() }
      })()
      const list = [...files]
      for (let offset = 0; offset < list.length; offset += 12)
        await Promise.all(list.slice(offset, offset + 12).map(([file, body]) => storage.write(prefix + '/' + file, body)))
      await storage.write(prefix + '/nexo-attestation.json', raw)
      const artifact = meta.kind === 'web'
        ? await storage.ingest({ ...scope, projectId: projectId ?? missionId, artifactId: id, uri, title: meta.title, manifestDigest: meta.sha256 })
        : await deliverables.commit(scope, { id: meta.id ?? id, kind: meta.kind, title: draft!.title, uri }, meta.version)
      return { uri, artifact }
    },
    async previous(launch: RunnerLaunch, id: string) {
      const old = await deliverables.read({ uid: launch.userId, missionId: launch.missionId, launchSeq: launch.seq }, id)
      const bucket = 'gs://' + env.NEXO_RUNNER_ARTIFACT_BUCKET + '/'
      if (!old.uri.startsWith(bucket)) throw new Problem(404, 'Entregable inexistente.')
      const prefix = old.uri.slice(bucket.length)
      const raw = await storage.read(prefix + '/content.json')
      if (!raw) throw new Problem(404, 'Entregable inexistente.')
      return { version: old.version, draft: parseDeliverable(old.kind, raw.toString('utf8')) }
    },
  }
}
