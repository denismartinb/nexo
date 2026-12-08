// P20 · GitHub de solo lectura con una GitHub App (bandera `github.read`).
//   - Instalación: la persona instala la app en sus repos desde GitHub; al volver, la API comprueba con su autorización
//     OAuth de un solo uso que esa instalación es suya (GET /user/installations) y guarda solo el número de instalación.
//   - Lectura: token de instalación de vida corta pedido **solo con permisos de lectura** (contents, metadata, actions).
//     Sin instalación propia que cubra el repo: anónimo (repos públicos). Repo que no se ve ⇒ «Necesito algo: acceso al repo».
//   - Datos: dueño `userId`, caducidad (`expireAt`, 400 días sin usarse), exportación (`GET /v1/github`, `/v1/me/export`)
//     y borrado (`DELETE /v1/github/:id` y con la cuenta), que además desinstala la app en GitHub.
import { createHash, createHmac, createPrivateKey, sign, timingSafeEqual, type KeyObject } from 'node:crypto'
import { Firestore } from '@google-cloud/firestore'
import { z } from 'zod'
import { firestoreCollectionName } from './firestore-collections.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { Problem } from './mission.ts'

export const GITHUB_RETENTION_MS = 400 * 86_400_000
const API = 'https://api.github.com'
const READ_ONLY = { contents: 'read', metadata: 'read', actions: 'read' } as const
const segment = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,99})$/

export type RepoRef = { owner: string; name: string }
/** «owner/repo», «github.com/owner/repo» o la URL del repo (con .git o rutas detrás). */
export function parseRepo(raw: string): RepoRef {
  const text = raw.trim().replace(/^https?:\/\//i, '').replace(/^(www\.)?github\.com\//i, '').replace(/\.git$/i, '')
  const [owner, name] = text.split(/[/?#]/)
  if (!owner || !name || !segment.test(owner) || !segment.test(name) || name.endsWith('.git')) throw new Problem(400, 'Usa el repo como propietario/nombre o su URL de GitHub.')
  return { owner, name }
}

export type GitHubInstallation = { userId: string; installationId: number; account: string; createdAt: number; usedAt: number; expireAt: number }
export interface GitHubInstallationStore {
  list(uid: string): Promise<GitHubInstallation[]>
  save(row: GitHubInstallation): Promise<void>
  remove(uid: string, installationId: number): Promise<boolean>
}
const key = (uid: string, id: number) => createHash('sha256').update(uid + ':' + id).digest('hex')
const clean = (row: GitHubInstallation): GitHubInstallation => ({ userId: row.userId, installationId: row.installationId, account: row.account,
  createdAt: row.createdAt, usedAt: row.usedAt, expireAt: row.expireAt })

export class MemoryGitHubInstallations implements GitHubInstallationStore {
  private rows = new Map<string, GitHubInstallation>()
  async list(uid: string) { return [...this.rows.values()].filter(r => r.userId === uid).map(clean) }
  async save(row: GitHubInstallation) { this.rows.set(key(row.userId, row.installationId), clean(row)) }
  async remove(uid: string, id: number) { return this.rows.delete(key(uid, id)) }
}

export class FirestoreGitHubInstallations implements GitHubInstallationStore {
  private readonly collection
  constructor(projectId: string, env: Record<string, string | undefined> = process.env) {
    this.collection = new Firestore({ projectId, databaseId: firestoreDatabaseId(env) }).collection(firestoreCollectionName('githubInstallations', env))
  }
  async list(uid: string) { return (await this.collection.where('userId', '==', uid).get()).docs.map(doc => clean(doc.data() as GitHubInstallation)) }
  async save(row: GitHubInstallation) { await this.collection.doc(key(row.userId, row.installationId)).set({ ...clean(row), expireAt: new Date(row.expireAt) }) }
  async remove(uid: string, id: number) {
    const doc = this.collection.doc(key(uid, id))
    const found = (await doc.get()).data() as GitHubInstallation | undefined
    if (!found || found.userId !== uid) return false
    await doc.delete()
    return true
  }
}

export type GitHubAppConfig = { appId: string; privateKey: string; slug: string; clientId: string; clientSecret: string; stateSecret: string }
export function githubAppConfig(env: Record<string, string | undefined>): GitHubAppConfig | undefined {
  const { NEXO_GITHUB_APP_ID: appId, NEXO_GITHUB_APP_KEY: privateKey, NEXO_GITHUB_APP_SLUG: slug, NEXO_GITHUB_CLIENT_ID: clientId,
    NEXO_GITHUB_CLIENT_SECRET: clientSecret } = env
  if (!appId || !privateKey || !slug || !clientId || !clientSecret) return undefined
  if (!/^\d{1,12}$/.test(appId) || !/^[a-z0-9-]{1,100}$/.test(slug)) throw new Error('Configuración de la GitHub App no válida.')
  // El estado de la instalación se firma con una clave derivada del secreto de la app (no hace falta otro secreto).
  return { appId, privateKey: privateKey.replace(/\\n/g, '\n'), slug, clientId, clientSecret,
    stateSecret: createHash('sha256').update('nexo-github-state:' + clientSecret).digest('hex') }
}

type Fetch = typeof fetch
type Json = Record<string, unknown>
const b64 = (value: string | Buffer) => Buffer.from(value).toString('base64url')

export class GitHubApp {
  private readonly key: KeyObject
  private tokens = new Map<number, { token: string; until: number }>()
  readonly config: GitHubAppConfig
  private readonly fetch: Fetch
  private readonly now: () => number
  constructor(config: GitHubAppConfig, options: { fetch?: Fetch; now?: () => number } = {}) {
    this.config = config; this.fetch = options.fetch ?? fetch; this.now = options.now ?? Date.now
    this.key = createPrivateKey(config.privateKey)
  }
  /** JWT de la app (RS256, 9 minutos, con 60 s de margen por relojes desajustados). */
  jwt() {
    const iat = Math.floor(this.now() / 1000) - 60
    const body = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + b64(JSON.stringify({ iat, exp: iat + 600, iss: this.config.appId }))
    return body + '.' + sign('sha256', Buffer.from(body), this.key).toString('base64url')
  }
  private async call(path: string, init: { method?: string; token?: string; body?: unknown } = {}) {
    const response = await this.fetch(API + path, { method: init.method ?? 'GET', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'Nexo',
        authorization: 'Bearer ' + (init.token ?? this.jwt()), ...(init.body ? { 'content-type': 'application/json' } : {}) },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}) })
    return { status: response.status, body: await response.json().catch(() => ({})) as Json }
  }
  /** Instalación de la app que cubre el repo, si la hay. */
  async repoInstallation(repo: RepoRef) {
    const r = await this.call(`/repos/${repo.owner}/${repo.name}/installation`)
    return r.status === 200 && typeof r.body.id === 'number' ? r.body.id : undefined
  }
  async installation(id: number) {
    const r = await this.call('/app/installations/' + id)
    if (r.status !== 200) return undefined
    const account = (r.body.account as { login?: string } | undefined)?.login
    return typeof account === 'string' ? { id, account } : undefined
  }
  /** Token de instalación de solo lectura, reutilizado hasta 5 minutos antes de caducar. */
  async token(id: number) {
    const cached = this.tokens.get(id)
    if (cached && cached.until > this.now()) return cached.token
    const r = await this.call(`/app/installations/${id}/access_tokens`, { method: 'POST', body: { permissions: READ_ONLY } })
    if (r.status !== 201 || typeof r.body.token !== 'string') throw new Problem(502, 'GitHub no dio acceso de lectura (' + r.status + ').')
    const until = Date.parse(String(r.body.expires_at)) - 5 * 60_000
    this.tokens.set(id, { token: r.body.token, until: Number.isFinite(until) ? until : this.now() + 30 * 60_000 })
    return r.body.token
  }
  async uninstall(id: number) {
    this.tokens.delete(id)
    const r = await this.call('/app/installations/' + id, { method: 'DELETE' })
    return r.status === 204 || r.status === 404
  }
  /** Las instalaciones que la persona puede administrar según su autorización OAuth de un solo uso. */
  async userInstallations(code: string) {
    const exchange = await this.fetch('https://github.com/login/oauth/access_token', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'Nexo' },
      body: JSON.stringify({ client_id: this.config.clientId, client_secret: this.config.clientSecret, code }) })
    const token = (await exchange.json().catch(() => ({})) as { access_token?: string }).access_token
    if (!exchange.ok || !token) throw new Problem(400, 'GitHub no confirmó la instalación. Vuelve a intentarlo.')
    const r = await this.call('/user/installations?per_page=100', { token })
    const ids = ((r.body.installations ?? []) as { id?: number }[]).map(i => i.id).filter((id): id is number => typeof id === 'number')
    return new Set(ids)
  }
}

export type WorkflowSummary = { name: string; runs: number; last?: { status: string; conclusion: string | null; durationMs?: number; startedAt?: string; url?: string }; medianMs?: number }
export type RepoRead =
  | { ok: true; repo: string; private: boolean; defaultBranch?: string; via: 'app' | 'anonimo'
      release: { tag: string; name?: string; publishedAt?: string; url?: string } | null
      workflows: WorkflowSummary[]; notes: string[] }
  | { ok: false; repo: string; necesita: 'acceso'; instalar?: string; text: string }
  | { ok: false; repo: string; problem: 'limite' | 'github'; text: string }

const median = (values: number[]) => {
  const s = values.toSorted((a, b) => a - b), m = s.length >> 1
  return s.length ? (s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2)) : undefined
}

export function summarizeRuns(runs: Json[]): WorkflowSummary[] {
  const byName = new Map<string, Json[]>()
  for (const run of runs) {
    const name = typeof run.name === 'string' ? run.name : 'workflow'
    byName.set(name, [...(byName.get(name) ?? []), run])
  }
  const duration = (run: Json) => {
    const start = Date.parse(String(run.run_started_at ?? run.created_at)), end = Date.parse(String(run.updated_at))
    return run.status === 'completed' && Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : undefined
  }
  return [...byName.entries()].slice(0, 8).map(([name, rows]) => {
    const completed = rows.filter(r => r.status === 'completed')
    const last = completed[0] ?? rows[0]
    const durationMs = duration(last)
    return { name, runs: rows.length, medianMs: median(completed.map(duration).filter((d): d is number => d !== undefined)),
      last: { status: String(last.status), conclusion: (last.conclusion as string | null) ?? null, ...(durationMs !== undefined ? { durationMs } : {}),
        ...(typeof last.run_started_at === 'string' ? { startedAt: last.run_started_at } : {}), ...(typeof last.html_url === 'string' ? { url: last.html_url } : {}) } }
  })
}

export class GitHubReader {
  readonly app?: GitHubApp
  private readonly store: GitHubInstallationStore
  private readonly fetch: Fetch
  private readonly now: () => number
  private readonly origin?: string
  constructor(options: { app?: GitHubApp; store: GitHubInstallationStore; fetch?: Fetch; now?: () => number; origin?: string }) {
    this.app = options.app; this.store = options.store; this.fetch = options.fetch ?? fetch; this.now = options.now ?? Date.now; this.origin = options.origin
  }
  /** Firma `uid.caducidad` para el ida y vuelta por GitHub (10 minutos). */
  state(uid: string) {
    if (!this.app) throw new Problem(503, 'GitHub no está configurado.')
    const exp = this.now() + 10 * 60_000
    return exp + '.' + createHmac('sha256', this.app.config.stateSecret).update(uid + '.' + exp).digest('base64url')
  }
  private validState(uid: string, state: string) {
    const [exp, sig] = state.split('.')
    if (!this.app || !exp || !sig || !(Number(exp) > this.now())) return false
    const want = createHmac('sha256', this.app.config.stateSecret).update(uid + '.' + exp).digest()
    const got = Buffer.from(sig, 'base64url')
    return got.length === want.length && timingSafeEqual(got, want)
  }
  installUrl(uid: string) {
    if (!this.app) throw new Problem(503, 'GitHub no está configurado.')
    return `https://github.com/apps/${this.app.config.slug}/installations/new?state=${encodeURIComponent(this.state(uid))}`
  }
  /** Lo que se enseña a la persona para dar acceso: la ruta de Nexo que la lleva a GitHub con el estado firmado. */
  accessLink() { return (this.origin ?? '') + '/v1/github/install' }

  async accept(uid: string, input: { installationId: number; code: string; state?: string }) {
    if (!this.app) throw new Problem(503, 'GitHub no está configurado.')
    // El estado, si viene, tiene que ser de esta persona y vigente; si no viene, decide la comprobación OAuth de abajo.
    if (input.state !== undefined && !this.validState(uid, input.state)) throw new Problem(400, 'El enlace de instalación caducó. Vuelve a empezar desde Nexo.')
    // Solo se guarda si GitHub confirma que esta persona administra la instalación.
    if (!(await this.app.userInstallations(input.code)).has(input.installationId)) throw new Problem(403, 'Esa instalación de GitHub no es tuya.')
    const found = await this.app.installation(input.installationId)
    if (!found) throw new Problem(404, 'GitHub no encuentra esa instalación.')
    const at = this.now()
    await this.store.save({ userId: uid, installationId: found.id, account: found.account, createdAt: at, usedAt: at, expireAt: at + GITHUB_RETENTION_MS })
    return found
  }
  async list(uid: string) { return (await this.store.list(uid)).filter(r => r.expireAt > this.now()) }
  async remove(uid: string, installationId: number) {
    if (!await this.store.remove(uid, installationId)) return false
    await this.app?.uninstall(installationId).catch(() => false)
    return true
  }
  async exportUser(uid: string) { return (await this.store.list(uid)).map(({ installationId, account, createdAt, usedAt, expireAt }) => ({ installationId, account, createdAt, usedAt, expireAt })) }
  async eraseUser(uid: string) { for (const row of await this.store.list(uid)) await this.remove(uid, row.installationId) }

  private async get(path: string, token?: string) {
    const response = await this.fetch(API + path, { redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'Nexo', ...(token ? { authorization: 'Bearer ' + token } : {}) } })
    return { status: response.status, limited: response.headers.get('x-ratelimit-remaining') === '0', body: await response.json().catch(() => ({})) as Json }
  }

  /** Repo, último release y últimas ejecuciones de CI con su duración. Solo lectura. */
  async read(uid: string, raw: string): Promise<RepoRead> {
    const repo = parseRepo(raw), full = repo.owner + '/' + repo.name
    const mine = this.app ? await this.list(uid) : []
    let token: string | undefined, used: GitHubInstallation | undefined
    if (this.app && mine.length) {
      const covering = await this.app.repoInstallation(repo).catch(() => undefined)
      used = mine.find(m => m.installationId === covering) ?? mine[0]
      token = await this.app.token(used.installationId)
    }
    const base = `/repos/${repo.owner}/${repo.name}`
    const info = await this.get(base, token)
    if (info.limited || info.status === 429) return { ok: false, repo: full, problem: 'limite', text: 'GitHub limita las consultas ahora mismo. Inténtalo más tarde.' }
    if (info.status === 404 || info.status === 403 || info.status === 401) {
      return { ok: false, repo: full, necesita: 'acceso', ...(this.app ? { instalar: this.accessLink() } : {}),
        text: `No veo ${full}: o es privado y Nexo no tiene acceso, o no existe.` + (this.app ? ' Para darle acceso de solo lectura, instala la app de Nexo en GitHub y elige ese repo.' : ' GitHub no está configurado en este entorno.') }
    }
    if (info.status !== 200) return { ok: false, repo: full, problem: 'github', text: 'GitHub respondió ' + info.status + '.' }
    if (used) await this.store.save({ ...used, usedAt: this.now(), expireAt: this.now() + GITHUB_RETENTION_MS }).catch(() => undefined)
    const [release, runs] = await Promise.all([this.get(base + '/releases/latest', token), this.get(base + '/actions/runs?per_page=30&exclude_pull_requests=true', token)])
    const notes: string[] = []
    if (release.status === 404) notes.push('El repo no tiene releases publicados.')
    if (runs.status !== 200) notes.push(runs.status === 403 || runs.status === 404 ? 'No puedo leer GitHub Actions de este repo.' : 'GitHub Actions respondió ' + runs.status + '.')
    else if (!((runs.body.workflow_runs ?? []) as unknown[]).length) notes.push('El repo no tiene ejecuciones de GitHub Actions.')
    notes.push('Duración = de que empieza la ejecución a su última actualización (incluye esperas en cola de los trabajos).')
    const rel = release.status === 200 ? release.body : undefined
    return { ok: true, repo: full, private: info.body.private === true, via: token ? 'app' : 'anonimo',
      ...(typeof info.body.default_branch === 'string' ? { defaultBranch: info.body.default_branch } : {}),
      release: rel ? { tag: String(rel.tag_name), ...(typeof rel.name === 'string' && rel.name ? { name: rel.name } : {}),
        ...(typeof rel.published_at === 'string' ? { publishedAt: rel.published_at } : {}), ...(typeof rel.html_url === 'string' ? { url: rel.html_url } : {}) } : null,
      workflows: runs.status === 200 ? summarizeRuns((runs.body.workflow_runs ?? []) as Json[]) : [], notes }
  }
}

// Con «Request user authorization during installation» GitHub vuelve a la Callback URL (no hay Setup URL) y puede no devolver
// `state`, p. ej. al cambiar los repos de la instalación («Redirect on update»). Lo que protege es la comprobación OAuth.
export const githubCallbackInput = z.object({ installation_id: z.coerce.number().int().positive(), code: z.string().min(1).max(200), state: z.string().min(10).max(200).optional() })
