// P22 · Nexo Data en la API: entrega por el remitente de Nexo (nunca el Gmail del dueño), clasificación con modelo y
// esfuerzo explícitos y tope, barrido, rutas del dueño detrás de `apps.data` y exportar/borrar con la cuenta.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { AppData, memoryAppStore } from '../projects/app-data.mjs'
import { createApp } from './app.ts'
import { AppsData, APPS_CLASSIFY_EFFORT, APPS_CLASSIFY_MODEL } from './apps-data.ts'
import { loadConfig } from './config.ts'
import { allowedEntrypoint } from './entrypoint.ts'
import { createServices } from './services.ts'

const env = { NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENGINE: 'runner',
  NPM_REGISTRY: 'https://nexo-agente-npm-proxy.nexo-agente-runner.svc.cluster.local:8443',
  NEXO_RUNNER_STORE_URL: 'https://nexo-agente-api.nexo-agente-runner.svc.cluster.local:8443' }
const manifest = { version: 1, collections: { gastos: {} },
  classify: { collection: 'gastos', text: 'concepto', target: 'categoria', labels: ['Comida', 'Otros'] } }
const uid = 'local-owner'

function fakes() {
  const mails: { raw: string; to: string; subject: string }[] = []
  const calls: Record<string, unknown>[] = []
  const sender = { name: 'nexo', available: async () => true,
    send: async (_uid: string, raw: string, email: { to: string; subject: string }) => { mails.push({ raw, to: email.to, subject: email.subject }); return { id: 'p1' } } }
  const gate = { claude: async (call: Record<string, unknown>) => {
    calls.push(call)
    return { text: 'Comida', model: APPS_CLASSIFY_MODEL, tokens: { inputTokens: 1, outputTokens: 1, cachedTokens: 0 }, costMicroCents: 10, latencyMs: 1 }
  } }
  return { mails, calls, sender, gate }
}

async function withApp(work: (base: string, context: ReturnType<typeof createServices>, f: ReturnType<typeof fakes>) => Promise<void>) {
  const config = loadConfig(env)
  const context = createServices(config)
  const f = fakes()
  const appsData = new AppsData({ db: memoryAppStore(), sender: f.sender, gate: f.gate as never })
  Object.assign(context, { appsData })
  ;(context.accounts as unknown as { appsData: AppsData }).appsData = appsData
  const server = createApp(config, undefined, context).listen(0, '127.0.0.1')
  await once(server, 'listening')
  try { await work('http://127.0.0.1:' + (server.address() as { port: number }).port, context, f) }
  finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
}
const json = (base: string, path: string, method = 'GET', body?: unknown) => fetch(base + path, { method,
  headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })

test('P22: las rutas internas solo existen en callbacks y las del dueño solo en la web', () => {
  for (const path of ['/internal/apps/deliver', '/internal/apps/classify', '/internal/apps/sweep']) {
    assert.equal(allowedEntrypoint('callbacks', path, 'POST'), true, path)
    assert.equal(allowedEntrypoint('web', path, 'POST'), false, path)
  }
  assert.equal(allowedEntrypoint('callbacks', '/v1/apps', 'GET'), false)
})

test('P22: el correo de una app sale por el remitente de Nexo y la clasificación lleva modelo, esfuerzo y tope', async () => {
  await withApp(async (base, context, f) => {
    const data = context.appsData!.data as AppData
    await data.provision({ slug: 'gastos', uid, project: 'users/x/projects/gastos', url: 'https://gastos.apps.example.org', ownerEmail: 'ana@example.com', manifest })
    // Un código pendiente, escrito por la pasarela: la API lo relee del almacén y lo entrega una vez.
    await context.appsData!.db.transaction(async tx => tx.set('nexo_appdata_v1/gastos/outbox/c1',
      { id: 'c1', kind: 'code', to: 'ana@example.com', state: 'pending', subject: 'Tu código para entrar: 123456', text: 'Tu código es 123456.', createdAt: 1 }))
    assert.deepEqual(await (await json(base, '/internal/apps/deliver', 'POST', { slug: 'gastos', id: 'c1' })).json(), { sent: true })
    assert.deepEqual(await (await json(base, '/internal/apps/deliver', 'POST', { slug: 'gastos', id: 'c1' })).json(), { sent: false, reason: 'sent' })
    assert.equal(f.mails.length, 1)
    assert.equal(f.mails[0].to, 'ana@example.com')
    assert.match(Buffer.from(f.mails[0].raw, 'base64url').toString(), /^To: ana@example\.com/m)
    assert.equal((await json(base, '/internal/apps/deliver', 'POST', { slug: 'gastos', id: '../x' })).status, 400)
    // Clasificar: Haiku con esfuerzo bajo, propósito propio y la app como «misión» del registro.
    assert.deepEqual(await (await json(base, '/internal/apps/classify', 'POST', { slug: 'gastos', text: 'Menú del día' })).json(), { label: 'Comida' })
    assert.deepEqual([f.calls[0].model, f.calls[0].effort, f.calls[0].purpose, f.calls[0].missionId], [APPS_CLASSIFY_MODEL, APPS_CLASSIFY_EFFORT, 'apps.classify', 'app:gastos'])
    assert.equal((await json(base, '/internal/apps/sweep', 'POST')).status, 200)
  })
})

test('P22: el dueño ve sus apps, decide quién entra (con la bandera), exporta y borra; la cuenta se lleva sus apps', async () => {
  await withApp(async (base, context) => {
    const data = context.appsData!.data as AppData
    await data.provision({ slug: 'gastos', uid, project: 'users/x/projects/gastos', url: 'https://gastos.apps.example.org', ownerEmail: 'ana@example.com', manifest })
    const listed = await (await json(base, '/v1/apps')).json()
    assert.deepEqual([listed.enabled, listed.apps.map((app: { slug: string }) => app.slug)], [false, ['gastos']])
    assert.equal((await json(base, '/v1/apps/gastos/members', 'PUT', { emails: ['luis@example.com'] })).status, 404, 'sin bandera no se cambia el acceso')
    await context.flags.set('apps.data', 'on', { userId: uid })
    const members = await (await json(base, '/v1/apps/gastos/members', 'PUT', { emails: ['luis@example.com'] })).json()
    assert.deepEqual(members.members, ['ana@example.com', 'luis@example.com'])
    assert.equal((await json(base, '/v1/apps/gastos/members', 'PUT', { emails: ['no-es-email'] })).status, 400)
    const exported = await json(base, '/v1/apps/gastos/export')
    assert.equal(exported.status, 200)
    assert.equal((await exported.json()).app.slug, 'gastos')
    assert.equal((await json(base, '/v1/apps/otra/export')).status, 404)
    // Exportar y borrar la cuenta (P29) pasan por aquí: lo cablea `createServices`.
    const account = await (context.accounts as unknown as { appsData: AppsData }).appsData.data.exportAccount(uid) as { app: { slug: string } }[]
    assert.deepEqual(account.map(app => app.app.slug), ['gastos'])
    const fresh = createServices(loadConfig(env))
    assert.equal((fresh.accounts as unknown as { appsData: unknown }).appsData, fresh.appsData)
    assert.equal((await json(base, '/v1/apps/gastos/data', 'DELETE')).status, 204)
    assert.deepEqual((await (await json(base, '/v1/apps')).json()).apps, [])
  })
})
