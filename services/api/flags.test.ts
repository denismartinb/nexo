import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { FLAG_NAMES, FLAG_TTL_MS, Flags, MemoryFlagBackend, parseFlagEnv, parseKill, type FlagBackend, type ShadowRecord } from './flags.ts'
import { Owner } from './owner.ts'
import { Problem } from './mission.ts'

const clock = () => { let t = 1_000; return { now: () => t, tick: (ms: number) => { t += ms } } }

test('P02 · por defecto todo apagado; el entorno enciende y lo que no se entiende no enciende nada', async () => {
  const warnings: string[] = []
  assert.deepEqual(parseFlagEnv('router.shadow=shadow, email.self=on, nope=on, team.live=maybe', m => warnings.push(m)),
    { 'router.shadow': 'shadow', 'email.self': 'on' })
  assert.equal(warnings.length, 2)
  assert.deepEqual(parseFlagEnv('{"verify.block":"shadow"}'), { 'verify.block': 'shadow' })
  const flags = new Flags(new MemoryFlagBackend(), { NEXO_FLAGS: 'email.self=on' })
  assert.equal(await flags.mode('verify.block'), 'off')
  assert.deepEqual(await flags.state('email.self'), { name: 'email.self', mode: 'on', source: 'env', pr: 'P16', about: (await flags.state('email.self')).about })
})

test('P02 · precedencia: apagado > usuario > global > entorno; la sombra solo existe donde tiene sentido', async () => {
  const c = clock()
  const flags = new Flags(new MemoryFlagBackend(), { NEXO_FLAGS: 'router.shadow=on,team.live=on', NEXO_FLAGS_KILL: 'team.live' }, c.now)
  assert.equal((await flags.state('team.live', 'u1')).source, 'kill')
  await flags.set('team.live', 'on', { userId: 'u1' })
  assert.equal(await flags.mode('team.live', 'u1'), 'off', 'el apagado gana incluso a un valor de usuario')
  await flags.set('router.shadow', 'shadow', 'global')
  assert.deepEqual([await flags.mode('router.shadow', 'u1'), (await flags.state('router.shadow', 'u1')).source], ['shadow', 'global'])
  await flags.set('router.shadow', 'on', { userId: 'u1' })
  assert.equal(await flags.mode('router.shadow', 'u1'), 'on')
  assert.equal(await flags.mode('router.shadow', 'u2'), 'shadow', 'otro usuario no hereda el valor de u1')
  await flags.set('router.shadow', null, { userId: 'u1' })
  assert.equal(await flags.mode('router.shadow', 'u1'), 'shadow')
  await flags.set('router.live', 'shadow', 'global')
  assert.equal(await flags.mode('router.live'), 'off', 'router.live no tiene sombra: «shadow» se lee como apagado')
  assert.deepEqual(parseKill('*').size, FLAG_NAMES.length)
})

test('P02 · apagado global inmediato en este proceso y en ≤ FLAG_TTL_MS en los demás; Firestore caído no enciende nada', async () => {
  const c = clock()
  const shared = new MemoryFlagBackend()
  const a = new Flags(shared, {}, c.now), b = new Flags(shared, {}, c.now)
  await a.set('email.self', 'on', 'global')
  assert.equal(await b.mode('email.self'), 'on')
  await a.set('email.self', 'off', 'global')
  assert.equal(await a.mode('email.self'), 'off', 'quien cambia lo ve al momento')
  assert.equal(await b.mode('email.self'), 'on', 'los demás procesos, como mucho hasta que caduque la caché')
  c.tick(FLAG_TTL_MS)
  assert.equal(await b.mode('email.self'), 'off')
  let fail = false
  const flaky: FlagBackend = { read: async id => { if (fail) throw new Error('Firestore'); return shared.read(id) }, write: (i, d) => shared.write(i, d), erase: i => shared.erase(i) }
  const cold = new Flags(flaky, {}, c.now)
  fail = true
  assert.equal(await cold.mode('email.self'), 'off')
  fail = false
  await shared.write('_global', { userId: '_global', modes: { 'verify.block': 'on' }, updatedAt: 0 })
  const warm = new Flags(flaky, {}, c.now)
  assert.equal(await warm.mode('verify.block'), 'on')
  fail = true; c.tick(FLAG_TTL_MS)
  assert.equal(await warm.mode('verify.block'), 'on', 'con Firestore caído se mantiene lo último conocido')
})

test('P02 · gate: en sombra calcula y registra sin actuar; un fallo de la sombra no rompe nada', async () => {
  const records: ShadowRecord[] = []
  const flags = new Flags(new MemoryFlagBackend(), {}, Date.now, r => records.push(r))
  const run = (shadow: () => Promise<unknown>) => flags.gate('router.shadow', 'u1', { live: async () => 'vivo', fallback: async () => 'nueva', shadow })
  assert.equal(await run(async () => 'seguir'), 'nueva')
  assert.equal(records.length, 0, 'apagada: la sombra ni se ejecuta')
  await flags.set('router.shadow', 'shadow', { userId: 'u1' })
  assert.equal(await run(async () => ({ decision: 'continue' })), 'nueva')
  assert.equal(await run(async () => { throw new Error('Haiku caído') }), 'nueva')
  await new Promise(r => setImmediate(r))
  assert.deepEqual(records.map(r => [r.flag, r.ok, r.result ?? r.error]), [['router.shadow', true, { decision: 'continue' }], ['router.shadow', false, 'Haiku caído']])
  await flags.set('router.shadow', 'on', { userId: 'u1' })
  assert.equal(await run(async () => 'x'), 'vivo')
})

test('P02 · exportar y borrar la cuenta incluyen las banderas del usuario', async () => {
  const flags = new Flags(new MemoryFlagBackend(), {})
  await flags.set('team.live', 'shadow', { userId: 'u1' })
  assert.deepEqual(await flags.exportUser('u1'), { 'team.live': 'shadow' })
  await flags.eraseUser('u1')
  assert.deepEqual(await flags.exportUser('u1'), {})
  assert.equal(await flags.mode('team.live', 'u1'), 'off')
})

test('P02 · la configuración del servicio entrega NEXO_FLAGS y NEXO_FLAGS_KILL a las banderas', async () => {
  const { createFlags } = await import('./flags.ts')
  const flags = createFlags(loadConfig({ NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_AUTH_MODE: 'local', NEXO_FLAGS: 'router.shadow=shadow,email.self=on', NEXO_FLAGS_KILL: 'email.self' }))
  assert.deepEqual([await flags.mode('router.shadow'), (await flags.state('email.self')).source], ['shadow', 'kill'])
})

test('P02 · HTTP: cada usuario lee las suyas; solo el dueño las cambia', async t => {
  t.mock.method(Owner.prototype, 'require', async (token?: string) => {
    if (token !== 'alice') throw new Problem(403, 'Identidad requerida')
    return { uid: token, email: token + '@example.org' }
  })
  const app = createApp(loadConfig({ NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_AUTH_MODE: 'iap', NEXO_OWNER_IAP_AUDIENCE: 'test', NEXO_ALLOWED_EMAILS: 'alice@example.org' }))
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const call = (path: string, user?: string, body?: unknown) => fetch(base + '/v1/' + path, {
    method: body ? 'PATCH' : 'GET', headers: { ...(user ? { 'X-Goog-IAP-JWT-Assertion': user } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  try {
    assert.equal((await call('me/flags')).status, 403)
    const before = await (await call('me/flags', 'alice')).json() as { flags: { name: string; mode: string }[] }
    assert.ok(before.flags.every(f => f.mode === 'off'))
    assert.equal((await call('flags', 'alice', { name: 'router.shadow', mode: 'sideways' })).status, 400)
    assert.equal((await call('flags', 'alice', { name: 'nope', mode: 'on' })).status, 400)
    const after = await (await call('flags', 'alice', { name: 'router.shadow', mode: 'shadow' })).json() as { flags: { name: string; mode: string; source: string }[] }
    assert.deepEqual(after.flags.find(f => f.name === 'router.shadow'), { ...after.flags.find(f => f.name === 'router.shadow'), mode: 'shadow', source: 'user' })
    assert.equal((await call('flags', undefined, { name: 'router.shadow', mode: 'on' })).status, 403)
  } finally { server.close() }
})
