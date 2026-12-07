import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { Owner } from './owner.ts'
import { Problem } from './mission.ts'

test('PATCH de apariencia valida identidad/origen/JSON; perfiles y previews HTTP no se comparten', async t => {
  t.mock.method(Owner.prototype, 'require', async (token?: string) => {
    if (token !== 'alice' && token !== 'bob') throw new Problem(403, 'Identidad requerida')
    return { uid: token, email: token + '@example.org' }
  })
  const app = createApp(loadConfig({ NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_AUTH_MODE: 'iap', NEXO_OWNER_IAP_AUDIENCE: 'test', NEXO_ALLOWED_EMAILS: 'alice@example.org,bob@example.org' }))
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const call = (path: string, user?: string, init: RequestInit = {}) => fetch(base + '/v1/' + path, {
    ...init, headers: { ...(user ? { 'X-Goog-IAP-JWT-Assertion': user } : {}), ...init.headers },
  })
  const patch = (theme: string, headers: Record<string, string> = {}) => ({ method: 'PATCH', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ theme }) })
  try {
    assert.equal((await call('me/settings')).status, 403)
    assert.equal((await call('me/settings', 'alice', patch('dark', { Origin: 'https://attacker.invalid' }))).status, 403)
    assert.equal((await call('me/settings', 'alice', patch('dark', { 'Content-Type': 'text/plain' }))).status, 415)
    assert.equal((await call('me/settings', 'alice', patch('sepia'))).status, 400)
    assert.deepEqual(await (await call('me/settings', 'alice', patch('dark'))).json(), { theme: 'dark', palette: 'brisa' })
    assert.deepEqual(await (await call('me/settings', 'bob')).json(), { theme: 'system', palette: 'brisa' })
    assert.deepEqual(await (await call('me/settings', 'alice')).json(), { theme: 'dark', palette: 'brisa' })
    const photo = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/wAALCAEAAQABAREA/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAA/ALM' +
      'A'.repeat(341) + '/9k='
    const avatar = (value: string | null) => ({ method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ photo: value }) })
    assert.equal((await call('me/avatar', undefined, avatar(photo))).status, 403)
    assert.equal((await call('me/avatar', 'alice', avatar(Buffer.from('<svg/>').toString('base64')))).status, 422)
    assert.equal((await call('me/avatar', 'alice', avatar(Buffer.alloc(65 * 1024).toString('base64')))).status, 413)
    const wrongSize = Buffer.from(photo, 'base64')
    wrongSize[wrongSize.indexOf(Buffer.from([0xff, 0xc0])) + 5] = 2
    assert.equal((await call('me/avatar', 'alice', avatar(wrongSize.toString('base64')))).status, 422)
    assert.deepEqual(await (await call('me/avatar', 'alice', avatar(photo))).json(), { initials: 'A', photo })
    assert.deepEqual(await (await call('me/avatar', 'bob')).json(), { initials: 'B', photo: null })
    assert.deepEqual(await (await call('me/avatar', 'alice')).json(), { initials: 'A', photo })
    assert.deepEqual(await (await call('me/avatar', 'alice', avatar(null))).json(), { initials: 'A', photo: null })
    assert.deepEqual(await (await call('me/avatar', 'alice')).json(), { initials: 'A', photo: null })
    assert.deepEqual(await (await call('me/settings', 'alice')).json(), { theme: 'dark', palette: 'brisa' })
    assert.equal((await call('me/preferences')).status, 403)
    const saveMemory = (memory: string) => ({ method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ memory }) })
    assert.deepEqual(await (await call('me/preferences', 'alice', saveMemory('Prefiero respuestas breves.'))).json(), { memory: 'Prefiero respuestas breves.' })
    assert.deepEqual(await (await call('me/preferences', 'bob')).json(), { memory: '' })
    assert.deepEqual(await (await call('me/preferences', 'alice', saveMemory(''))).json(), { memory: '' })
    const response = await call('missions', 'alice', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'theme-preview-http-test' }, body: JSON.stringify({ goal: 'Prepara una web HTML de ejemplo' }) })
    assert.equal(response.status, 202)
    const mission = await response.json() as { id: string }
    for (let attempt = 0; attempt < 100; attempt++) {
      const state = await (await call('missions/' + mission.id, 'alice')).json() as { state: string }
      if (state.state === 'completed') break
      await delay(10)
    }
    assert.equal((await call('missions/' + mission.id + '/preview', 'bob')).status, 404)
    const preview = await call('missions/' + mission.id + '/preview', 'alice')
    assert.equal(preview.status, 200)
    assert.ok(preview.headers.get('content-security-policy')?.includes('sandbox allow-scripts'))
    assert.ok(preview.headers.get('content-type')?.includes('text/html'))
    assert.ok((await preview.text()).includes('<html'))
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
})
