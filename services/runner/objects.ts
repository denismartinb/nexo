import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import type { GoogleAuth } from 'google-auth-library'
import type { RunnerWorkspace } from './workspace.ts'

const exec = promisify(execFile)
const maxBytes = 50 * 1024 * 1024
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

export class GcsRunnerObjects implements RunnerObjects {
  private readonly auth: GoogleAuth
  private readonly bucket: string
  private readonly prefix: string
  constructor(auth: GoogleAuth, bucket: string, uid: string, missionId: string) {
    if (!/^[a-z0-9][a-z0-9._-]{1,220}$/.test(bucket)) throw new Error('Bucket no válido.')
    this.auth = auth
    this.bucket = bucket
    this.prefix = `users/${uid}/missions/${missionId}/`
  }

  async save(profile: string) {
    const object = `${this.prefix}sessions/${randomUUID()}.tar.gz`
    await this.put(object, await archive(profile, 'projects'))
    return object
  }

  async load(object: string, profile: string) {
    const sessionPrefix = this.prefix + 'sessions/'
    if (!object.startsWith(sessionPrefix) || !/^[a-f\d-]{36}\.tar\.gz$/.test(object.slice(sessionPrefix.length))) {
      throw new Error('Referencia de sesión no válida.')
    }
    const client = await this.auth.getClient()
    const { data } = await client.request<ArrayBuffer>({
      url: `https://storage.googleapis.com/storage/v1/b/${this.bucket}/o/${encodeURIComponent(object)}?alt=media`,
      responseType: 'arraybuffer', timeout: 10_000,
    })
    const dataPath = join(profile, '.restore.tar.gz')
    const bytes = Buffer.from(data)
    if (bytes.length > maxBytes) throw new Error('La sesión supera el tamaño permitido.')
    await writeFile(dataPath, bytes, { flag: 'wx', mode: 0o600 })
    await exec('tar', ['-xzf', dataPath, '--no-same-owner', '--no-same-permissions', '-C', profile], { timeout: 10_000 })
  }

  upload: RunnerWorkspace['uploadArtifact'] = async dir => {
    const artifactId = randomUUID()
    const object = `${this.prefix}artifacts/${artifactId}.tar.gz`
    await this.put(object, await archive(dir, '.'))
    return { uri: `gs://${this.bucket}/${object}`, artifactId }
  }

  private async put(object: string, data: Buffer) {
    const client = await this.auth.getClient()
    await client.request({
      url: `https://storage.googleapis.com/upload/storage/v1/b/${this.bucket}/o?uploadType=media&ifGenerationMatch=0&name=${encodeURIComponent(object)}`,
      method: 'POST', data, headers: { 'Content-Type': 'application/gzip' }, timeout: 12_000, retry: false,
    })
  }
}
