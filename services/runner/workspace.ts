import { spawn } from 'node:child_process'
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

export interface RunnerWorkspace {
  exec(cmd: string, opts?: { cwd?: string; timeoutMs?: number; env?: Record<string, string> }): Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean }>
  readFile(path: string): Promise<Buffer>
  writeFile(path: string, data: string | Buffer): Promise<void>
  uploadArtifact(dir: string, meta: { kind: 'web' | 'file' | 'document' | 'table' | 'chart'; title: string }): Promise<{ uri: string; artifactId: string }>
}

const defaultTimeoutMs = 120_000
const maxTimeoutMs = 600_000
const maxOutputBytes = 1024 * 1024

function capture() {
  const chunks: Buffer[] = []
  let bytes = 0
  return {
    append(chunk: Buffer) {
      const prefix = chunk.subarray(0, maxOutputBytes - bytes)
      if (prefix.length) chunks.push(prefix)
      bytes += prefix.length
    },
    text: () => Buffer.concat(chunks, bytes).toString('utf8'),
  }
}

async function assertArtifactTree(dir: string) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) await assertArtifactTree(join(dir, entry.name))
    else if (!entry.isFile()) throw new Error('El artefacto solo admite directorios y archivos regulares.')
  }
}

export class LocalRunnerWorkspace implements RunnerWorkspace {
  private root: string
  private caFile?: string
  private uploader?: RunnerWorkspace['uploadArtifact']

  constructor({ root = '/work', caFile, uploader }: { root?: string; caFile?: string; uploader?: RunnerWorkspace['uploadArtifact'] } = {}) {
    this.root = root
    this.caFile = caFile
    this.uploader = uploader
  }

  private async resolve(path: string, kind: 'file' | 'directory', create = false) {
    if (isAbsolute(path) || path.includes('\0') || path.split('/').includes('..')) {
      throw new Error('La ruta debe ser relativa al espacio de trabajo.')
    }
    const parts = path.split('/').filter(part => part && part !== '.')
    let current = await realpath(this.root)
    if (!parts.length && kind === 'file') throw new Error('Se requiere una ruta de archivo.')
    for (const [index, part] of parts.entries()) {
      current = join(current, part)
      const directory = index < parts.length - 1 || kind === 'directory'
      const stat = await lstat(current).catch(error => {
        if (create && error.code === 'ENOENT') return undefined
        throw error
      })
      if (!stat && directory) await mkdir(current, { recursive: true })
      if (stat && !(directory ? stat.isDirectory() : stat.isFile())) {
        throw new Error('Ruta no válida: no se permiten enlaces simbólicos ni archivos especiales.')
      }
    }
    return current
  }

  async exec(cmd: string, { cwd = '.', timeoutMs = defaultTimeoutMs, env }: Parameters<RunnerWorkspace['exec']>[1] = {}) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new Error('Tiempo de ejecución no válido.')
    const dir = await this.resolve(cwd, 'directory')
    const registry = process.env.NPM_REGISTRY ?? process.env.npm_config_registry
    return new Promise<Awaited<ReturnType<RunnerWorkspace['exec']>>>((resolve, reject) => {
      const child = spawn('/bin/sh', ['-c', cmd], {
        cwd: dir,
        env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: this.root,
          ...(registry ? { npm_config_registry: registry, npm_config_ignore_scripts: 'true', npm_config_replace_registry_host: 'always' } : {}),
          ...env,
          ...(this.caFile ? { NODE_EXTRA_CA_CERTS: this.caFile, NPM_CONFIG_CAFILE: this.caFile } : {}) },
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      const stdout = capture()
      const stderr = capture()
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        if (!child.pid) return
        try { process.kill(-child.pid, 'SIGKILL') }
        catch { child.kill('SIGKILL') }
      }, Math.min(timeoutMs, maxTimeoutMs))
      child.stdout.on('data', stdout.append)
      child.stderr.on('data', stderr.append)
      child.once('error', error => { clearTimeout(timer); reject(error) })
      child.once('close', code => {
        clearTimeout(timer)
        resolve({ code: code ?? (timedOut ? 124 : 1), stdout: stdout.text(), stderr: stderr.text(), timedOut })
      })
    })
  }

  async readFile(path: string) { return readFile(await this.resolve(path, 'file')) }

  async installInputs(files: { name: string; data: string }[]) {
    for (const file of files) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,110}$/.test(file.name)) throw new Error('Nombre de adjunto no válido.')
      await this.writeFile('inputs/' + file.name, Buffer.from(file.data, 'base64'))
    }
  }

  async listFiles(path: string) {
    const entries = await readdir(await this.resolve(path, 'directory'), { withFileTypes: true })
    return entries.filter(entry => entry.isFile() || entry.isDirectory()).slice(0, 500)
      .map(entry => ({ name: entry.name, type: entry.isDirectory() ? 'directory' : 'file' }))
  }

  async writeFile(path: string, data: string | Buffer) {
    await writeFile(await this.resolve(path, 'file', true), data)
  }

  async uploadArtifact(dir: string, meta: Parameters<RunnerWorkspace['uploadArtifact']>[1]) {
    const path = await this.resolve(dir, 'directory')
    if (!this.uploader) throw new Error('No hay un almacén de artefactos configurado.')
    await assertArtifactTree(path)
    return this.uploader(path, meta)
  }
}
