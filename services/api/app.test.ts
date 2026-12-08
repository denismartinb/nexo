import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { Engine } from './engine.ts'
import { asUser } from './user-context.ts'
import { createServices } from './services.ts'

const local = { NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_AUTH_MODE: 'local' }
test('sirve el borrador privado mientras espera y la web final tras recibir los proyectos', async () => {
  const config = loadConfig(local)
  const context = createServices(config)
  const server = createApp(config, undefined, { ...context, schedule: async () => {} }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const post = (path: string, body: object) => fetch(origin + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(body),
  })
  try {
    const created = await post('/v1/missions', {
      goal: 'Hazme una web para mi estudio con mis 2 últimos proyectos. Prepara un borrador local; no publiques. Pídeme los proyectos que falten.',
      model: 'scripted',
    })
    assert.equal(created.status, 202)
    const { id, state } = await created.json()
    assert.equal(state, 'waiting')
    const path = '/v1/missions/' + id
    const preview = await fetch(origin + path + '/preview')
    assert.equal(preview.status, 200)
    assert.match(await preview.text(), /Borrador provisional/)
    const final = await post(path + '/chat', { text: '1. Biblioteca\n2. Mercado' })
    assert.equal(final.status, 200)
    assert.equal((await final.json()).state, 'completed')
    assert.match(await (await fetch(origin + path + '/preview')).text(), /<li>Biblioteca<\/li><li>Mercado<\/li>/)
  } finally {
    server.close()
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

test('un único POST de aprobación espera el fin del trabajo activo y registra la decisión', async t => {
  const config = loadConfig(local)
  const context = createServices(config)
  const engine = new Engine(context.store, {
    plan: async () => [{ id: 'approve', title: 'Revisar datos', instruction: 'Preparar el resumen.',
      tool: 'draft', dependsOn: [], risks: ['personal_data'] }],
    run: async () => 'Resumen', expand: async () => undefined, reply: async () => '', verify: async () => ({ ok: true, reason: 'Válido' }),
  })
  const user = { uid: 'local-owner', email: '' }
  const id = await asUser(user, async () => {
    const mission = await engine.create(crypto.randomUUID(), { goal: 'Prepara un resumen' })
    await engine.work(mission.id)
    await engine.work(mission.id)
    await context.store.change(mission.id, current => {
      assert.equal(current?.state, 'waiting')
      current.lease = { id: 'worker-activo', until: Date.now() + 30_000 }
      return { value: undefined, mission: current }
    })
    return mission.id
  })
  const resolve = engine.resolve.bind(engine)
  const blocked: number[] = []
  t.mock.method(engine, 'resolve', async (...args: Parameters<typeof resolve>) => {
    try { return await resolve(...args) }
    catch (error) {
      if (error && typeof error === 'object' && 'status' in error && error.status === 423) {
        blocked.push(error.status)
        await context.store.change(id, current => {
          assert.ok(current?.lease)
          delete current.lease
          return { value: undefined, mission: current }
        })
      }
      throw error
    }
  })
  const server = createApp(config, undefined, { ...context, engine, schedule: async () => {} }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/v1/decisions/' + id + '.approve/resolve'
  const post = (version: number) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ choice: 'approve', version }) })
  try {
    assert.equal((await post(2)).status, 409)
    assert.deepEqual(blocked, [])
    const response = await post(1)
    assert.equal(response.status, 200)
    assert.deepEqual(blocked, [423])
    const mission = await asUser(user, () => context.store.read(id))
    assert.equal(mission?.decisions[0].choice, 'approve')
    assert.equal(mission?.events.filter(event => event.type === 'decision.resolved').length, 1)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
