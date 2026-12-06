import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'

const local = { NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_AUTH_MODE: 'local' }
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
    assert.match(await (await fetch(origin + '/mision/' + id, { headers: { Accept: 'text/html' } })).text(), /Nexo-SPA/)
    assert.equal((await fetch(origin + '/v1/nonexistent')).status, 404)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(folder, { recursive: true, force: true })
  }
})
