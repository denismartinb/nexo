// P20 · I-T2: GitHub de solo lectura: duración de workflows, último release; repo privado sin permiso ⇒ «Necesito algo».
import assert from 'node:assert/strict'
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { test } from 'node:test'
import { GitHubApp, GitHubReader, githubAppConfig, MemoryGitHubInstallations, parseRepo, summarizeRuns, type GitHubAppConfig } from './github.ts'

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const config: GitHubAppConfig = githubAppConfig({ NEXO_GITHUB_APP_ID: '123', NEXO_GITHUB_APP_KEY: pem, NEXO_GITHUB_APP_SLUG: 'nexo-lectura',
  NEXO_GITHUB_CLIENT_ID: 'Iv1.abc', NEXO_GITHUB_CLIENT_SECRET: 'secreto' })!
const now = Date.UTC(2026, 11, 8, 9)
const runs = [
  { name: 'CI', status: 'in_progress', conclusion: null, run_started_at: '2026-12-08T08:55:00Z', updated_at: '2026-12-08T08:58:00Z', html_url: 'https://github.com/o/r/actions/runs/5' },
  { name: 'CI', status: 'completed', conclusion: 'success', run_started_at: '2026-12-08T07:00:00Z', updated_at: '2026-12-08T07:12:30Z', html_url: 'https://github.com/o/r/actions/runs/4' },
  { name: 'CI', status: 'completed', conclusion: 'failure', run_started_at: '2026-12-07T07:00:00Z', updated_at: '2026-12-07T07:10:00Z' },
  { name: 'CI', status: 'completed', conclusion: 'success', run_started_at: '2026-12-06T07:00:00Z', updated_at: '2026-12-06T07:20:00Z' },
  { name: 'Docs', status: 'completed', conclusion: 'success', run_started_at: '2026-12-08T06:00:00Z', updated_at: '2026-12-08T06:02:00Z' },
]

type Route = (url: URL, init: RequestInit) => { status: number; body?: unknown; headers?: Record<string, string> } | undefined
function fakeFetch(route: Route, seen: { url: string; auth?: string; body?: unknown }[] = []) {
  return (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input)
    const headers = init.headers as Record<string, string>
    seen.push({ url: url.pathname + url.search, auth: headers?.authorization, ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) })
    const r = route(url, init) ?? { status: 404, body: { message: 'Not Found' } }
    return new Response(r.status === 204 ? null : JSON.stringify(r.body ?? {}), { status: r.status, headers: r.headers })
  }) as unknown as typeof fetch
}

const publicRepo: Route = url => {
  if (url.pathname === '/repos/microsoft/vscode') return { status: 200, body: { private: false, default_branch: 'main' } }
  if (url.pathname === '/repos/microsoft/vscode/releases/latest') return { status: 200, body: { tag_name: '1.107.0', name: 'November 2026', published_at: '2026-12-04T17:00:00Z', html_url: 'https://github.com/microsoft/vscode/releases/tag/1.107.0' } }
  if (url.pathname === '/repos/microsoft/vscode/actions/runs') return { status: 200, body: { workflow_runs: runs } }
  return undefined
}

test('P20: el repo se acepta como propietario/nombre o como URL', () => {
  for (const raw of ['microsoft/vscode', 'github.com/microsoft/vscode', 'https://github.com/microsoft/vscode.git', 'https://github.com/microsoft/vscode/actions?x=1'])
    assert.deepEqual(parseRepo(raw), { owner: 'microsoft', name: 'vscode' }, raw)
  for (const raw of ['vscode', 'https://gitlab.com/', '../etc/passwd', 'a/../b'.replace('/../', '/..'), 'o/r r']) assert.throws(() => parseRepo(raw), raw)
})

test('P20 · I-T2: duración de los workflows (última y mediana) y último release, de un repo público y sin cuenta', async () => {
  const seen: { url: string; auth?: string }[] = []
  const reader = new GitHubReader({ store: new MemoryGitHubInstallations(), fetch: fakeFetch(publicRepo, seen), now: () => now })
  const result = await reader.read('denis', 'https://github.com/microsoft/vscode')
  assert.ok(result.ok)
  assert.equal(result.via, 'anonimo')
  assert.deepEqual(result.release, { tag: '1.107.0', name: 'November 2026', publishedAt: '2026-12-04T17:00:00Z', url: 'https://github.com/microsoft/vscode/releases/tag/1.107.0' })
  const ci = result.workflows.find(w => w.name === 'CI')!
  assert.deepEqual([ci.runs, ci.last?.durationMs, ci.last?.conclusion, ci.medianMs], [4, 750_000, 'success', 750_000], 'la última terminada, no la que sigue en marcha')
  assert.equal(result.workflows.find(w => w.name === 'Docs')!.last?.durationMs, 120_000)
  assert.ok(seen.every(s => !s.auth), 'sin credenciales')
  assert.deepEqual(summarizeRuns([]), [])
})

test('P20 · I-T2: repo privado sin permiso ⇒ «Necesito algo: acceso al repo» con el enlace para darlo', async () => {
  const app = new GitHubApp(config, { fetch: fakeFetch(() => undefined), now: () => now })
  const reader = new GitHubReader({ app, store: new MemoryGitHubInstallations(), fetch: fakeFetch(() => undefined), now: () => now, origin: 'https://nexo.example' })
  const result = await reader.read('denis', 'denis/privado')
  assert.ok(!result.ok && 'necesita' in result)
  assert.equal(result.necesita, 'acceso')
  assert.equal(result.instalar, 'https://nexo.example/v1/github/install')
  assert.match(result.text, /privado/)
  // Sin la app configurada también lo dice, sin enlace.
  const bare = await new GitHubReader({ store: new MemoryGitHubInstallations(), fetch: fakeFetch(() => undefined) }).read('denis', 'denis/privado')
  assert.ok(!bare.ok && 'necesita' in bare && !bare.instalar)
  // Límite de GitHub: no se confunde con falta de acceso.
  const limited = await new GitHubReader({ store: new MemoryGitHubInstallations(),
    fetch: fakeFetch(() => ({ status: 403, body: {}, headers: { 'x-ratelimit-remaining': '0' } })) }).read('denis', 'microsoft/vscode')
  assert.ok(!limited.ok && 'problem' in limited && limited.problem === 'limite')
})

test('P20: con la app instalada por la persona, token de instalación de solo lectura, reutilizado', async () => {
  const seen: { url: string; auth?: string; body?: unknown }[] = []
  const appRoute: Route = (url, init) => {
    if (url.pathname === '/repos/denis/privado/installation') return { status: 200, body: { id: 77 } }
    if (url.pathname === '/app/installations/77/access_tokens' && init.method === 'POST') return { status: 201, body: { token: 'ghs_lectura', expires_at: new Date(now + 3_600_000).toISOString() } }
    if (url.pathname === '/repos/denis/privado') return (init.headers as Record<string, string>).authorization === 'Bearer ghs_lectura' ? { status: 200, body: { private: true } } : { status: 404 }
    if (url.pathname === '/repos/denis/privado/releases/latest') return { status: 404 }
    if (url.pathname === '/repos/denis/privado/actions/runs') return { status: 200, body: { workflow_runs: [] } }
    return undefined
  }
  const fetch = fakeFetch(appRoute, seen)
  const app = new GitHubApp(config, { fetch, now: () => now })
  const store = new MemoryGitHubInstallations()
  await store.save({ userId: 'denis', installationId: 77, account: 'denis', createdAt: now, usedAt: now, expireAt: now + 1_000 })
  const reader = new GitHubReader({ app, store, fetch, now: () => now })
  const first = await reader.read('denis', 'denis/privado')
  assert.ok(first.ok)
  assert.deepEqual([first.via, first.private, first.release], ['app', true, null])
  assert.ok(first.notes.some(n => /releases/.test(n)) && first.notes.some(n => /Actions/.test(n)))
  await reader.read('denis', 'denis/privado')
  const minted = seen.filter(s => s.url.endsWith('/access_tokens'))
  assert.equal(minted.length, 1, 'el token se reutiliza mientras dura')
  assert.deepEqual(minted[0].body, { permissions: { contents: 'read', metadata: 'read', actions: 'read' } })
  // El JWT de la app es RS256 válido y del emisor configurado.
  const [h, p, s] = app.jwt().split('.')
  assert.ok(verify('sha256', Buffer.from(h + '.' + p), createPublicKey(pem), Buffer.from(s, 'base64url')))
  assert.equal(JSON.parse(Buffer.from(p, 'base64url').toString()).iss, '123')
  // Usarla alarga su caducidad (400 días desde el último uso).
  assert.ok((await store.list('denis'))[0].expireAt > now + 300 * 86_400_000)
  // Otra persona no usa la instalación de Denis.
  const other = await reader.read('otra', 'denis/privado')
  assert.ok(!other.ok && 'necesita' in other)
})

test('P20: la instalación solo se guarda si GitHub confirma que es de la persona; se exporta y se borra desinstalando', async () => {
  const seen: { url: string; auth?: string }[] = []
  const route: Route = (url, init) => {
    if (url.href === 'https://github.com/login/oauth/access_token') return { status: 200, body: { access_token: 'ghu_una_vez' } }
    if (url.pathname === '/user/installations') return { status: 200, body: { installations: [{ id: 77 }] } }
    if (url.pathname === '/app/installations/77' && init.method === 'GET') return { status: 200, body: { id: 77, account: { login: 'denis' } } }
    if (url.pathname === '/app/installations/88' && init.method === 'GET') return { status: 200, body: { id: 88, account: { login: 'otro' } } }
    if (url.pathname === '/app/installations/77' && init.method === 'DELETE') return { status: 204 }
    return undefined
  }
  const fetch = fakeFetch(route, seen)
  const reader = new GitHubReader({ app: new GitHubApp(config, { fetch, now: () => now }), store: new MemoryGitHubInstallations(), fetch, now: () => now })
  const state = reader.state('denis')
  assert.match(reader.installUrl('denis'), /^https:\/\/github\.com\/apps\/nexo-lectura\/installations\/new\?state=/)
  await assert.rejects(reader.accept('denis', { installationId: 77, code: 'c', state: 'x.y' }), /caducó/)
  await assert.rejects(reader.accept('otra', { installationId: 77, code: 'c', state }), /caducó/, 'el estado va ligado a la persona')
  await assert.rejects(reader.accept('denis', { installationId: 88, code: 'c', state }), /no es tuya/)
  assert.deepEqual(await reader.accept('denis', { installationId: 77, code: 'c', state }), { id: 77, account: 'denis' })
  // Sin estado (GitHub no lo devuelve al actualizar la instalación): decide la comprobación OAuth.
  assert.deepEqual(await reader.accept('denis', { installationId: 77, code: 'c' }), { id: 77, account: 'denis' })
  await assert.rejects(reader.accept('denis', { installationId: 88, code: 'c' }), /no es tuya/)
  assert.deepEqual((await reader.exportUser('denis')).map(r => [r.installationId, r.account]), [[77, 'denis']])
  assert.deepEqual(await reader.exportUser('otra'), [])
  await reader.eraseUser('denis')
  assert.deepEqual(await reader.exportUser('denis'), [])
  assert.ok(seen.some(s => s.url === '/app/installations/77' && s.auth?.startsWith('Bearer ey')), 'desinstala con el JWT de la app')
  assert.equal(await reader.remove('denis', 77), false)
})

test('P20: sin la configuración completa no hay app (solo repos públicos)', () => {
  assert.equal(githubAppConfig({ NEXO_GITHUB_APP_ID: '1' }), undefined)
  assert.throws(() => githubAppConfig({ NEXO_GITHUB_APP_ID: 'x', NEXO_GITHUB_APP_KEY: pem, NEXO_GITHUB_APP_SLUG: 's', NEXO_GITHUB_CLIENT_ID: 'c', NEXO_GITHUB_CLIENT_SECRET: 's' }))
})
