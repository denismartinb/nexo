import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { createApp } from './app.ts'
import { ClaudeWorker } from './claude.ts'
import { loadConfig } from './config.ts'
import { Problem } from './mission.ts'
import { authConfiguration, localOwnerEnabled, Owner } from './owner.ts'
import { createServices } from './services.ts'
const ownerEmail = 'owner@example.org'

test('NEXO_LOCAL_OWNER solo habilita el titular en modo memoria fuera de producción', () => {
  assert.equal(localOwnerEnabled(undefined, 'development', 'memory'), false)
  assert.equal(localOwnerEnabled('1', 'development', 'memory'), true)
  assert.equal(localOwnerEnabled('1', 'test', 'memory'), true)
  assert.throws(() => localOwnerEnabled('1', 'production', 'memory'), /no está permitido en producción/)
  assert.throws(() => localOwnerEnabled('1', 'development', 'firestore'), /requiere NEXO_STORE=memory/)
  assert.throws(() => localOwnerEnabled('', 'production', 'firestore'), /no está permitido en producción/)
})

test('Claude requiere la aserción firmada de IAP y el titular exacto', async () => {
  const owner = new Owner('nexo-test', async (token, aud) => {
    assert.equal(aud, 'nexo-test')
    if (token === 'forged') throw Error('firma inválida')
    return { email: token === 'owner' ? ownerEmail : 'other@example.org', sub: '1234' }
  }, [ownerEmail])
  await owner.require('owner')
  await assert.rejects(owner.require('other'), { status: 403 })
  await assert.rejects(owner.require('forged'), { status: 403 })
  await assert.rejects(owner.require(), { status: 403 })
  await assert.rejects(new Owner().require('owner'), { status: 403 })
})

test('IAP borra solo los datos Nexo del UID verificado, con confirmación y origen propio', async () => {
  const otherEmail = 'other@example.org'
  const config = loadConfig({
    NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENTRYPOINT: 'web', NEXO_AUTH_MODE: 'iap',
    NEXO_OWNER_IAP_AUDIENCE: 'test', NEXO_ALLOWED_EMAILS: [ownerEmail, otherEmail].join(','),
  })
  const context = createServices(config)
  const ownerUid = 'iap.owner:123'
  const otherUid = 'iap.other:456'
  context.owner = new Owner('test', async token => token === 'owner' ? { email: ownerEmail, sub: ownerUid }
    : token === 'other' ? { email: otherEmail, sub: otherUid } : undefined, [ownerEmail, otherEmail])
  const server = createApp(config, undefined, context).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const confirmed = { confirm: 'BORRAR' }
  const request = (path: string, token?: string, body?: unknown, origin: string | null = base, method = 'POST') => fetch(base + '/v1/me/' + path, {
    headers: {
      'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}),
      ...(token ? { 'X-Goog-IAP-JWT-Assertion': token } : {}),
    },
    ...(body ? { method, body: JSON.stringify(body) } : {}),
  })
  const preferences = async (token: string) => (await request('preferences', token)).json()
  try {
    const health = await fetch(base + '/v1/health', { headers: { 'X-Goog-IAP-JWT-Assertion': 'owner' } })
    assert.equal((await health.json()).canEraseIapData, true)
    assert.equal((await request('export', 'owner')).status, 404)
    assert.equal((await request('preferences', 'owner', { memory: 'propia' }, base, 'PATCH')).status, 200)
    assert.equal((await request('preferences', 'other', { memory: 'ajena' }, base, 'PATCH')).status, 200)
    assert.equal((await request('delete', undefined, confirmed)).status, 403)
    assert.equal((await request('delete', 'forged', confirmed)).status, 403)
    assert.equal((await request('delete', 'owner', {})).status, 400)
    assert.equal((await request('delete', 'owner', confirmed, null)).status, 403)
    assert.equal((await request('delete', 'owner', confirmed, 'https://other.example.org')).status, 403)
    assert.equal((await request('delete', 'owner', { ...confirmed, uid: otherUid })).status, 400)
    assert.equal((await request('delete?uid=' + encodeURIComponent(otherUid), 'owner', confirmed)).status, 400)
    assert.deepEqual(await preferences('owner'), { memory: 'propia' })
    assert.deepEqual(await preferences('other'), { memory: 'ajena' })

    const removed = await request('delete', 'owner', confirmed)
    assert.equal(removed.status, 200)
    assert.deepEqual(await removed.json(), { deleted: true })
    assert.equal(await context.accounts.isDeleted(ownerUid), false)
    assert.deepEqual(await preferences('owner'), { memory: '' })
    assert.deepEqual(await preferences('other'), { memory: 'ajena' })
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})

test('el payload inválido se rechaza antes de contactar al worker y no se devuelve', async () => {
  const worker = new ClaudeWorker(undefined, undefined, true)
  await assert.rejects(worker.submit({ attempt: '4e2c878b-4ebe-4b2f-83a4-b27338f6cf1a', code: 'invalid sentinel!' }),
    { status: 400, message: 'Código no válido.' })
})

test('el borrado IAP limpia solo el perfil Claude dedicado del titular y permite reintentar', async t => {
  const ownerUid = 'accounts.google.com:123456789012345678901'
  const otherEmail = 'other@example.org'
  const dedicated = { NEXO_CLAUDE_URL: 'https://claude.nexo-agente.internal:8443',
    NEXO_CLAUDE_AUDIENCE: 'nexo-agente-claude-worker', NEXO_CLAUDE_OWNER_UID: ownerUid }
  const cases = [
    { name: 'titular', calls: 1, status: 200 },
    { name: 'otro UID IAP', caller: 'other', calls: 0, status: 200 },
    { name: 'worker compartido', env: { NEXO_CLAUDE_URL: 'https://claude.shared.example.org:8443',
      NEXO_CLAUDE_AUDIENCE: 'nexo-claude-worker' }, calls: 0, status: 200 },
    { name: 'sin worker', env: { NEXO_CLAUDE_URL: '' }, calls: 0, status: 200 },
    { name: 'sin UID configurado', env: { NEXO_CLAUDE_OWNER_UID: undefined }, calls: 0, status: 503 },
    { name: 'audiencia discordante', env: { NEXO_CLAUDE_AUDIENCE: 'nexo-claude-worker' }, calls: 0, status: 503 },
    { name: 'ruta de desconexión no disponible', failure: new Problem(404, 'No existe'), calls: 1, status: 503 },
    { name: 'worker ocupado', failure: new Problem(409, 'Ocupado'), calls: 1, status: 503 },
    { name: 'error de conexión', failure: new Error('No disponible'), calls: 1, status: 503 },
  ]
  for (const scenario of cases) await t.test(scenario.name, async t => {
    const config = loadConfig({
      NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENTRYPOINT: 'web', NEXO_AUTH_MODE: 'iap',
      NEXO_OWNER_IAP_AUDIENCE: 'test', NEXO_ALLOWED_EMAILS: [ownerEmail, otherEmail].join(','),
      ...dedicated, ...scenario.env,
    })
    const context = createServices(config)
    context.owner = new Owner('test', async token => token === 'owner' ? { email: ownerEmail, sub: ownerUid }
      : token === 'other' ? { email: otherEmail, sub: 'iap.other:456' } : undefined, [ownerEmail, otherEmail])
    const disconnect = t.mock.method(context.claude, 'disconnect', async () => {
      if (scenario.failure) throw scenario.failure
      return { state: 'disconnected', canSubmit: false, available: true }
    })
    const server = createApp(config, undefined, context).listen(0, '127.0.0.1')
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
    t.after(async () => {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    })
    const headers = { 'Content-Type': 'application/json', Origin: base, 'X-Goog-IAP-JWT-Assertion': scenario.caller ?? 'owner' }
    const preferences = base + '/v1/me/preferences'
    assert.equal((await fetch(preferences, { method: 'PATCH', headers, body: JSON.stringify({ memory: 'propia' }) })).status, 200)
    const erase = () => fetch(base + '/v1/me/delete', { method: 'POST', headers, body: JSON.stringify({ confirm: 'BORRAR' }) })
    const response = await erase()
    assert.equal(response.status, scenario.status)
    assert.equal(disconnect.mock.callCount(), scenario.calls)
    assert.deepEqual(await (await fetch(preferences, { headers })).json(), { memory: scenario.status === 200 ? '' : 'propia' })
    if (scenario.failure && scenario.status === 503) {
      disconnect.mock.mockImplementation(async () => ({ state: 'disconnected', canSubmit: false, available: true }))
      assert.equal((await erase()).status, 200)
      assert.equal(disconnect.mock.callCount(), 2)
      assert.deepEqual(await (await fetch(preferences, { headers })).json(), { memory: '' })
    }
  })
})

test('el arranque exige autenticación explícita y una lista de admisión', () => {
  assert.throws(() => authConfiguration({}), /Configura NEXO_AUTH_MODE/)
  assert.throws(() => authConfiguration({ NEXO_STORE: 'memory', NEXO_MODEL: 'scripted' }), /Configura NEXO_AUTH_MODE/)
  assert.throws(() => authConfiguration({ NEXO_AUTH_MODE: 'iap', NEXO_OWNER_IAP_AUDIENCE: 'aud' }), /NEXO_ALLOWED_EMAILS/)
  assert.throws(() => authConfiguration({ NEXO_AUTH_MODE: 'local', NODE_ENV: 'production' }), /producción/)
  assert.deepEqual(authConfiguration({ NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory' }), { local: true, allowedEmails: [] })
  assert.deepEqual(authConfiguration({ NEXO_AUTH_MODE: 'iap', NEXO_OWNER_IAP_AUDIENCE: 'aud', NEXO_ALLOWED_EMAILS: ' A@example.org, b@example.org ' }).allowedEmails, ['a@example.org', 'b@example.org'])
})
