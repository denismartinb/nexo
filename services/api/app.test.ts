import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { createServices } from './services.ts'
import { ModelCatalog, vertexModels } from './model-catalog.ts'

const local = { NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_AUTH_MODE: 'local' }
test('Ajustes valida y aplica el modelo guardado; una cuenta nueva usa Opus global', async () => {
  const config = loadConfig({ ...local, NEXO_ANTHROPIC_VERTEX_LOCATION: 'europe-west1' })
  const context = createServices(config)
  const opus = context.vertexConfigs.find(model => model.id === 'claude-opus-5-5')!
  assert.equal(opus.location, 'global')
  const flash = vertexModels.find(model => model.id === 'gemini-2.5-flash')!
  context.modelCatalog = new ModelCatalog({ project: 'test', candidates: [opus, flash],
    claudeStatus: async () => ({ state: 'connected', canSubmit: true }), probe: async () => ({ available: true }) })
  context.modelInstances.set(opus.id, context.scripted!)
  context.modelInstances.set(flash.id, context.scripted!)
  const server = createApp(config, context).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const root = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/v1/'
  const write = (path: string, method: string, body: object) => fetch(root + path, { method, body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() } })
  try {
    assert.deepEqual(await (await fetch(root + 'me/model')).json(), { provider: 'vertex', vertexModel: opus.id })
    const first = await write('missions', 'POST', { goal: 'Prepara un resumen inicial' })
    assert.equal(first.status, 202)
    assert.equal((await first.json()).model, opus.id)
    assert.equal((await write('me/model', 'PATCH', { provider: 'vertex', vertexModel: 'desconocido' })).status, 400)
    const preference = { provider: 'vertex', vertexModel: flash.id }
    assert.deepEqual(await (await write('me/model', 'PATCH', preference)).json(), preference)
    const second = await write('missions', 'POST', { goal: 'Prepara otro resumen' })
    assert.equal(second.status, 202)
    assert.equal((await second.json()).model, flash.id)
    const subscription = { provider: 'claude', vertexModel: flash.id }
    assert.deepEqual(await (await write('me/model', 'PATCH', subscription)).json(), subscription)
    assert.deepEqual(await (await fetch(root + 'me/model')).json(), subscription)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
test('config valida el modo de arranque y los límites antes de crear servicios', () => {
  assert.throws(() => loadConfig({}), /autenticación|Configura/)
  assert.throws(() => loadConfig({ ...local, PORT: '-1' }))
  assert.throws(() => loadConfig({ ...local, NEXO_MAX_OUTPUT_TOKENS: '0' }))
  assert.throws(() => loadConfig({ ...local, NEXO_CLAUDE_MONTHLY_FALLBACK_CENTS: 'NaN' }))
  assert.equal(loadConfig(local).scriptedMode, true)
})

test('la app compuesta conserva las rutas reales y sirve enlaces profundos sin interceptar /v1', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'nexo-app-'))
  await writeFile(join(folder, 'index.html'), '<!doctype html><title>Nexo-SPA</title>')
  const app = createApp(loadConfig({ ...local, NEXO_WEB_DIR: folder }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  try {
    const health = await (await fetch(origin + '/v1/health')).json()
    assert.equal(health.user.uid, 'local-owner')
    assert.equal((await fetch(origin + '/v1/models')).status, 200)
    assert.equal((await fetch(origin + '/v1/threads')).status, 200)
    assert.equal((await fetch(origin + '/v1/automations')).status, 200)
    const response = await fetch(origin + '/v1/missions', { method: 'POST', headers: {
      'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID(),
    }, body: JSON.stringify({ goal: 'Prepara un informe breve', model: 'scripted' }) })
    assert.equal(response.status, 202)
    const { id } = await response.json()
    const deadline = Date.now() + 10_000
    let state = ''
    while (Date.now() < deadline) {
      state = (await (await fetch(origin + '/v1/missions/' + id)).json()).state
      if (state === 'completed') break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.equal(state, 'completed')
    const dayResponse = await fetch(origin + '/v1/day')
    assert.equal(dayResponse.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(await dayResponse.json(), { working: 0, pending: 0, missions: [] })
    const timelineResponse = await fetch(origin + '/v1/timeline')
    assert.equal(timelineResponse.headers.get('cache-control'), 'private, no-store')
    const timeline = await timelineResponse.json()
    assert.equal(timeline.missions[0].id, id)
    assert.equal(timeline.missions[0].state, 'completed')
    assert.ok(timeline.missions[0].chat.some((message: { role: string }) => message.role === 'assistant'))
    assert.equal(timeline.nextCursor, null)
    assert.equal((await fetch(origin + '/v1/timeline?before=invalid')).status, 400)
    assert.equal((await fetch(origin + '/v1/timeline?limit=51')).status, 400)
    assert.match(await (await fetch(origin + '/mision/' + id, { headers: { Accept: 'text/html' } })).text(), /Nexo-SPA/)
    assert.equal((await fetch(origin + '/v1/nonexistent')).status, 404)
    const missionUrl = origin + '/v1/missions/' + id
    assert.equal((await fetch(missionUrl, { method: 'DELETE', headers: { Origin: 'https://other.example' } })).status, 403)
    assert.deepEqual(await (await fetch(missionUrl, { method: 'DELETE' })).json(), { deleted: true })
    assert.equal((await fetch(missionUrl)).status, 404)
    assert.equal((await (await fetch(origin + '/v1/timeline')).json()).missions.some((mission: { id: string }) => mission.id === id), false)
    assert.deepEqual(await (await fetch(missionUrl, { method: 'DELETE' })).json(), { deleted: true })
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(folder, { recursive: true, force: true })
  }
})
