import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

export class WorkerError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

export function officialUrl(output) {
  for (const match of output.matchAll(/https:\/\/[^\s\x00-\x1f<>"']+/g)) {
    try {
      const url = new URL(match[0])
      if (url.origin === 'https://claude.ai' && url.pathname === '/oauth/authorize' &&
          !url.username && !url.password && !url.hash &&
          (url.searchParams.has('client_id') || /^\?[A-Za-z0-9_-]{32,160}$/.test(url.search))) return url.href
    } catch {}
  }
}

export class Session {
  #attempt
  #wasConnected = false
  #quota = false
  #active = 0
  #profileOnly = false
  #disconnecting = false
  #statusCheck
  constructor({ command, profile, allowCodes = false, launch = spawn, tty = '/usr/bin/script', now = Date.now, ttl = 180_000 }) {
    Object.assign(this, { command, profile, allowCodes, launch, tty, now, ttl })
  }
  env() {
    return { PATH: process.env.PATH, HOME: this.profile, CLAUDE_CONFIG_DIR: this.profile + '/.claude',
      TERM: 'dumb', BROWSER: 'true', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }
  }
  cli(args, interactive = false) {
    const env = this.env()
    const stdio = ['pipe', 'pipe', 'pipe']
    if (interactive) return this.launch(this.tty, ['-qef', '-E', 'never', '-c', 'exec "$NEXO_CLI" auth login --claudeai', '/dev/null'],
      { cwd: '/tmp', env: { ...env, NEXO_CLI: this.command }, stdio })
    return this.launch(this.command, args, { cwd: '/tmp', env, stdio })
  }
  async status() {
    const attempt = this.#attempt
    if (attempt) return { state: 'connecting', attempt: attempt.id, expiresAt: attempt.expiresAt,
      ...(attempt.url && !attempt.used ? { url: attempt.url } : {}), canSubmit: this.allowCodes }
    if (this.#disconnecting) return { state: 'disconnected' }
    if (!this.#statusCheck) this.#statusCheck = this.#status().finally(() => { this.#statusCheck = undefined })
    return this.#statusCheck
  }
  async #status() {
    const text = await new Promise(resolve => {
      const child = this.cli(['auth', 'status', '--json'])
      let output = ''
      const timer = setTimeout(() => { child.kill('SIGKILL'); resolve('') }, 6000)
      child.stdout.on('data', chunk => { if (output.length < 16_384) output += chunk })
      child.stderr.resume()
      child.on('close', () => { clearTimeout(timer); resolve(output) })
      child.on('error', () => { clearTimeout(timer); resolve('') })
      child.stdin.end()
    })
    let connected = false
    try {
      const result = JSON.parse(text)
      connected = result.loggedIn === true && result.authMethod === 'claude.ai'
    } catch {}
    if (connected) this.#wasConnected = true
    return { state: connected ? this.#quota ? 'quota_exhausted' : 'connected' : this.#wasConnected ? 'expired' : 'disconnected',
      canSubmit: this.allowCodes }
  }
  async start() {
    if (this.#disconnecting || this.#active) throw new WorkerError(409, 'Worker ocupado.')
    if (this.#attempt) return this.status()
    const child = this.cli(['auth', 'login', '--claudeai'], true)
    const attempt = { child, id: randomUUID(), expiresAt: this.now() + this.ttl, used: false }
    this.#attempt = attempt
    let buffer = ''
    let ready
    const waiting = new Promise(resolve => { ready = resolve })
    const expire = setTimeout(() => child.kill('SIGTERM'), this.ttl)
    expire.unref()
    const onExit = () => {
      clearTimeout(expire)
      buffer = ''
      if (this.#attempt === attempt) this.#attempt = undefined
      ready()
    }
    child.on('error', onExit)
    child.on('close', onExit)
    child.stdin.on('error', () => {})
    const consume = chunk => {
      if (attempt.url || attempt.used) return
      buffer = (buffer + chunk).slice(-16_384)
      const candidate = officialUrl(buffer.slice(0, Math.max(buffer.lastIndexOf('\n'), buffer.lastIndexOf('\r')) + 1))
      if (candidate) { attempt.url = candidate; buffer = ''; ready() }
    }
    child.stdout.on('data', consume)
    child.stderr.on('data', consume)
    await Promise.race([waiting, delay(3000, undefined, { ref: false })])
    return this.status()
  }
  submit(id, code) {
    if (!this.allowCodes) throw new WorkerError(403, 'No se ha habilitado el uso de códigos reales.')
    const attempt = this.#attempt
    if (!attempt || attempt.id !== id || attempt.used || !attempt.url || this.now() >= attempt.expiresAt) {
      throw new WorkerError(409, 'El intento de autorización ya no está disponible.')
    }
    if (typeof code !== 'string' || !/^[A-Za-z0-9._~#%/+\x3d-]{6,2048}$/.test(code)) {
      throw new WorkerError(400, 'Código no válido.')
    }
    attempt.used = true
    delete attempt.url
    attempt.child.stdin.write(code + '\r')
  }
  async disconnect() {
    if (this.#disconnecting || this.#active) throw new WorkerError(409, 'Worker ocupado.')
    this.#disconnecting = true
    try {
      const attempt = this.#attempt
      if (attempt) {
        const stopped = new Promise(resolve => attempt.child.once('close', resolve))
        attempt.child.kill('SIGTERM')
        await Promise.race([stopped, delay(4000).then(() => { if (this.#attempt === attempt) throw new WorkerError(503, 'No se pudo detener el intento.') })])
      }
      await this.#statusCheck
      await rm(this.profile + '/.claude', { recursive: true, force: true })
      await rm(this.profile + '/.claude.json', { force: true })
      this.#wasConnected = false
      this.#quota = false
    } finally { this.#disconnecting = false }
    return { state: 'disconnected', canSubmit: this.allowCodes }
  }
  async run(work, { profileOnly = false } = {}) {
    if ((!profileOnly && !this.allowCodes) || this.#disconnecting || this.#attempt) throw new WorkerError(409, 'Claude no disponible.')
    if (this.#active && this.#profileOnly !== profileOnly) throw new WorkerError(503, 'Worker ocupado.')
    if (!profileOnly) {
      const { state } = await this.status()
      if (!['connected', 'quota_exhausted'].includes(state) || this.#disconnecting || this.#attempt) throw new WorkerError(409, 'Claude no disponible.')
    }
    if (this.#active >= 3 || (this.#active && this.#profileOnly !== profileOnly)) throw new WorkerError(503, 'Worker ocupado.')
    this.#profileOnly = profileOnly
    this.#active++
    try {
      const result = await work()
      this.#quota = false
      return result
    } catch (err) {
      if (err?.status === 429) this.#quota = true
      throw err
    } finally { this.#active-- }
  }
}
