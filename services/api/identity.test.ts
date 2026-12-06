import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { test } from 'node:test'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { Problem } from './mission.ts'
import { createServices } from './services.ts'

test('la web pública verifica sesión, admite al titular y canjea cada invitación una sola vez', async () => {
  const config = loadConfig({
    NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENTRYPOINT: 'web', NEXO_AUTH_MODE: 'identity',
    NEXO_IDENTITY_API_KEY: 'identity-key', NEXO_GOOGLE_CLIENT_ID: 'client.apps.googleusercontent.com',
    NEXO_PUBLIC_ORIGIN: 'https://nexo.example.org', NEXO_ALLOWED_EMAILS: 'owner@example.org',
    NEXO_INVITE_HASHES: createHash('sha256').update('invitación-piloto').digest('hex'),
  })
  const context = createServices(config)
  const server = createApp(config, {
    async exchange(credential) { return credential },
    async verify(token) {
      if (!['owner', 'ana', 'luis'].includes(token)) throw new Problem(401, 'Identidad no válida.')
      return { uid: 'identity:' + token, email: token + '@example.org', name: token }
    },
  }, context).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const headers = { 'Content-Type': 'application/json', Origin: config.env.NEXO_PUBLIC_ORIGIN! }
  const login = (credential: string, invite?: string, origin = headers.Origin) => fetch(base + '/auth/session', {
    method: 'POST', headers: { ...headers, Origin: origin }, body: JSON.stringify({ credential, invite }),
  })
  const api = (token: string, path: string, body?: unknown, origin = headers.Origin) => fetch(base + '/v1/' + path, {
    headers: { ...headers, Origin: origin, Cookie: '__Host-nexo-session=' + token, 'Idempotency-Key': 'onboarding-first-mission' },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  })
  try {
    assert.equal((await (await fetch(base + '/auth/config')).json()).googleClientId, config.env.NEXO_GOOGLE_CLIENT_ID)
    assert.equal((await fetch(base + '/v1/health', { headers: { 'X-Goog-IAP-JWT-Assertion': 'owner' } })).status, 401)
    assert.equal((await login('owner', undefined, 'https://other.example.org')).status, 403)
    assert.equal((await login('invalid')).status, 401)
    assert.equal((await login('owner')).status, 200)
    const waiting = await login('ana')
    assert.equal(waiting.status, 403)
    assert.equal((await waiting.json()).waitlisted, true)
    assert.equal(waiting.headers.get('set-cookie'), null)
    assert.equal((await api('ana', 'me')).status, 403)
    const admitted = await login('ana', 'invitación-piloto')
    assert.equal(admitted.status, 200)
    assert.match(admitted.headers.get('set-cookie')!, /__Host-nexo-session=ana;.*HttpOnly; Secure; SameSite=Strict/)
    assert.equal((await login('luis', 'invitación-piloto')).status, 403)
    assert.equal((await login('ana')).status, 200)
    const health = await api('ana', 'health')
    assert.equal(health.headers.get('X-Nexo-User'), 'identity:ana')
    assert.equal((await health.json()).ownerAccess, false)
    assert.equal((await api('ana', 'claude')).status, 404)
    assert.equal((await api('ana', 'missions', { goal: 'Mi primer encargo', model: 'claude' })).status, 400)
    assert.equal((await api('ana', 'missions', { goal: 'Mi primer encargo' }, 'https://other.example.org')).status, 403)
    const mission = await api('ana', 'missions', { goal: 'Mi primer encargo' })
    assert.equal(mission.status, 202)
    const { id } = await mission.json()
    await context.audit.write('mission.decision', id, 'approve', 'identity:ana')
    await context.audit.write('mission.decision', 'otro', 'reject', 'identity:owner')
    assert.equal((await (await api('ana', 'audit')).json()).entries[0].resource, id)
    assert.equal((await api('owner', 'missions/' + id)).status, 404)
    assert.deepEqual(await (await api('ana', 'me')).json(), { name: 'ana', onboarded: false })
    assert.equal((await api('ana', 'me/onboarding', { name: 'Ana', timezone: 'Europe/Madrid' })).status, 200)
    const usage = await (await api('ana', 'me/usage')).json()
    assert.equal(usage.currency, 'USD')
    assert.equal(usage.billable, false)
    assert.equal(usage.plan, 'free')
    assert.deepEqual(usage.missions, [])
    assert.deepEqual(await (await api('ana', 'me')).json(), { name: 'Ana', timezone: 'Europe/Madrid', onboarded: true })
    assert.deepEqual(await (await api('owner', 'me')).json(), { name: 'owner', onboarded: false })
    for (const [path, body] of [
      ['missions/' + id], ['missions/' + id + '/events'], ['missions/' + id + '/preview'], ['missions/' + id + '/media?url=https://example.org'],
      ['missions/' + id + '/outputs/' + 'a'.repeat(64)], ['missions/' + id + '/retry', {}], ['missions/' + id + '/cancel', {}],
      ['missions/' + id + '/chat', { text: 'Cambiar' }], ['canvas/' + id], ['canvas/' + id + '/generate', {}],
      ['projects/' + id + '/build'], ['projects/' + id + '/preview'], ['projects/' + id + '/screenshot'], ['projects/' + id + '/release'],
      ['browser/' + id + '/frames'], ['browser/' + id + '/action', {}],
    ] as const) assert.ok([404, 409].includes((await api('owner', path, body)).status), path)
    const routine = await api('ana', 'automations', { title: 'Rutina privada', trigger: { kind: 'webhook' }, action: { kind: 'mission', goal: 'Informe' } })
    assert.equal(routine.status, 201)
    const routineId = (await routine.json()).rule.id
    assert.deepEqual(await (await api('owner', 'automations')).json(), [])
    for (const [action, body] of [['state', { active: false }], ['delete', {}]] as const)
      assert.equal((await api('owner', 'automations/' + routineId + '/' + action, body)).status, 404)
    const exported = await api('ana', 'me/export')
    assert.equal(exported.headers.get('content-disposition'), 'attachment; filename=nexo-datos.json')
    const data = await exported.json()
    assert.equal(data.missions[0].id, id)
    assert.deepEqual(data.audit.map((entry: { resource: string }) => entry.resource), [id])
    assert.deepEqual((await (await api('owner', 'me/export')).json()).missions, [])
    assert.equal((await api('ana', 'me/delete', { confirm: 'no' })).status, 400)
    const removed = await api('ana', 'me/delete', { confirm: 'BORRAR' })
    assert.equal(removed.status, 200)
    assert.match(removed.headers.get('set-cookie')!, /__Host-nexo-session=;/)
    assert.equal((await api('ana', 'me/export')).status, 403)
    await context.audit.write('mission.decision', id, 'approve', 'identity:ana')
    assert.deepEqual(await context.audit.exportUser('identity:ana'), [])
    assert.equal((await context.audit.exportUser('identity:owner')).length, 1)
    assert.equal((await api('owner', 'health')).status, 200)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
