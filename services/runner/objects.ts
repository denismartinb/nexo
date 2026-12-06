import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { gzipSync } from 'node:zlib'
import type { RunnerHttp } from './remote.ts'
import type { RunnerWorkspace } from './workspace.ts'
import { artifactChunkSize, artifactDigest, maxArtifactArchive, maxArtifactContent, maxRunnerObject } from './transfer.ts'

const exec = promisify(execFile)
const maxBytes = maxRunnerObject
export interface RunnerObjects {
  load(object: string, profile: string): Promise<void>
  save(profile: string): Promise<string>
  upload: RunnerWorkspace['uploadArtifact']
}

async function archive(dir: string, source: string) {
  const { stdout } = await exec('tar', ['-czf', '-', '-C', dir, source], {
    encoding: 'buffer', maxBuffer: maxBytes, timeout: 15_000,
  })
  return stdout
}

export class FileRunnerObjects implements RunnerObjects {
  private readonly root: string
  constructor(root: string) { this.root = root }
  async save(profile: string) {
    const id = randomUUID()
    await mkdir(this.root, { recursive: true })
    await cp(join(profile, 'projects'), join(this.root, id), { recursive: true })
    return id
  }
  async load(object: string, profile: string) {
    if (!/^[a-f\d-]{36}$/.test(object)) throw new Error('Referencia de sesión no válida.')
    await cp(join(this.root, object), join(profile, 'projects'), { recursive: true })
  }
  upload: RunnerWorkspace['uploadArtifact'] = async dir => {
    const artifactId = randomUUID()
    const destination = join(this.root, 'artifacts', artifactId)
    await mkdir(destination, { recursive: true })
    await cp(dir, destination, { recursive: true })
    return { uri: pathToFileURL(destination).href, artifactId }
  }
}

export class HttpRunnerObjects implements RunnerObjects {
  private readonly http: RunnerHttp
  constructor(http: RunnerHttp) { this.http = http }

  private object(kind: string, id: string) {
    const { userId, missionId, seq } = this.http.launch
    return '/internal/runner/object?' + new URLSearchParams({ kind, id, userId, missionId, seq: String(seq) })
  }

  async save(profile: string) {
    const object = randomUUID()
    await this.http.request(this.object('sessions', object), new Uint8Array(await archive(profile, 'projects')), 'application/gzip')
    return object
  }

  async load(object: string, profile: string) {
    if (!/^[a-f\d-]{36}$/.test(object)) throw new Error('Referencia de sesión no válida.')
    const response = await this.http.request(this.object('sessions', object))
    const dataPath = join(profile, '.restore.tar.gz')
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length > maxBytes) throw new Error('La sesión supera el tamaño permitido.')
    await writeFile(dataPath, bytes, { flag: 'wx', mode: 0o600 })
    try { await exec('tar', ['-xzf', dataPath, '--no-same-owner', '--no-same-permissions', '-C', profile], { timeout: 10_000 }) }
    finally { await rm(dataPath, { force: true }) }
  }

  upload: RunnerWorkspace['uploadArtifact'] = async dir => {
    const artifactId = randomUUID()
    const response = await this.http.request(this.object('artifacts', artifactId), new Uint8Array(await archive(dir, '.')), 'application/gzip')
    const { uri } = await response.json() as { uri: string }
    return { uri, artifactId }
  }

  async delivery(dir: string, metadata: Record<string, unknown>, signal?: AbortSignal) {
    const files = new Map<string, Buffer>()
    let bytes = 0
    for (const file of await readdir(dir, { recursive: true, withFileTypes: true })) {
      if (file.isDirectory()) continue
      if (!file.isFile()) throw new Error('La entrega solo admite archivos regulares.')
      const path = join(file.parentPath, file.name)
      const content = await readFile(path)
      if ((bytes += content.length) > maxArtifactContent || files.size >= 1900) throw new Error('La entrega supera el tamaño permitido.')
      files.set(path.slice(dir.length + 1), content)
    }
    const manifest = join(dir, 'nexo-attestation.json')
    await writeFile(manifest, JSON.stringify({ ...metadata, sha256: artifactDigest(files) }), { flag: 'wx', mode: 0o600 })
    try {
      const { stdout } = await exec('tar', ['--format=ustar', '-czf', '-', '-C', dir, '.'],
        { encoding: 'buffer', maxBuffer: maxArtifactArchive, timeout: 30_000, signal })
      const artifactId = randomUUID()
      const path = this.object('artifacts', artifactId) + '&delivery=1'
      const upload = (query: string, bytes: Buffer) => this.http.request(path + query, new Uint8Array(bytes),
        'application/gzip', signal ? AbortSignal.any([signal, AbortSignal.timeout(120_000)]) : AbortSignal.timeout(120_000))
      if (stdout.length > artifactChunkSize) {
        let count = 0
        for (let offset = 0; offset < stdout.length; offset += artifactChunkSize) {
          const part = await upload('&part=' + count++, gzipSync(stdout.subarray(offset, offset + artifactChunkSize), { level: 0 }))
          await part.body?.cancel()
        }
        return { artifactId, ...await (await upload('&parts=' + count, gzipSync(Buffer.alloc(0)))).json() as {
          uri: string; artifact: import('../../packages/contracts/src/events.ts').Artifact
        } }
      }
      const response = await upload('', stdout)
      return { artifactId, ...await response.json() as { uri: string; artifact: import('../../packages/contracts/src/events.ts').Artifact } }
    } finally { await rm(manifest, { force: true }) }
  }
}
