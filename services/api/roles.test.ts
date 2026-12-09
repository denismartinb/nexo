// P26 · Campeones y prueba de papeles: lectura de evals/roles.json, prueba por usuario con caducidad y rutas del dueño.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { Flags, MemoryFlagBackend, ROLES_TRIAL_MAX_MS } from './flags.ts'
import { Problem } from './mission.ts'
import { Owner } from './owner.ts'
import { loadRoles, userOverrides } from './roles.ts'

test('P26: evals/roles.json se valida al cargar; uno inválido no se usa y queda registrado', () => {
  const lines: string[] = []
  const shipped = loadRoles({}, l => lines.push(l))
  assert.equal(shipped?.measuredAt, null, 'el del repo está sin medir: no cambia nada')
  const dir = mkdtempSync(join(tmpdir(), 'roles-'))
  const bad = join(dir, 'bad.json'), good = join(dir, 'good.json')
  writeFileSync(bad, JSON.stringify({ version: 1, measuredAt: '2026-12-09', roles: { code: [{ model: 'gemini-4-neon' }] } }))
  writeFileSync(good, JSON.stringify({ version: 1, measuredAt: '2026-12-09', roles: { code: [{ model: 'claude-opus-5-5', effort: 'high' }] } }))
  assert.equal(loadRoles({ NEXO_ROLES_FILE: bad }, l => lines.push(l)), undefined)
  assert.match(lines.at(-1)!, /roles\.invalid.*bucle/)
  assert.deepEqual(loadRoles({ NEXO_ROLES_FILE: good })?.roles.code, [{ model: 'claude-opus-5-5', effort: 'high' }])
  assert.equal(loadRoles({ NEXO_ROLES_FILE: join(dir, 'no-existe.json') }, () => {}), undefined)
})

test('P26: la prueba de papeles es por usuario, caduca (máx. 72 h), gana a los campeones y no toca las banderas', async () => {
  let t = 1_000
  const flags = new Flags(new MemoryFlagBackend(), {}, () => t)
  await flags.set('team.live', 'shadow', { userId: 'u1' })
  const champions = { version: 1 as const, measuredAt: '2026-12-09T10:00:00Z', roles: { code: [{ model: 'claude-opus-5-5' as const, effort: 'high' as const }], research: [{ model: 'claude-haiku-5-5' as const }] } }
  assert.deepEqual((await userOverrides(champions, flags, 'u1')).overrides, champions.roles)
  await flags.setRolesTrial('u1', { arm: 'opus-low', overrides: { code: [{ model: 'claude-opus-5-5', effort: 'low' }] }, ttlMs: 999 * 3_600_000 })
  const mine = await userOverrides(champions, flags, 'u1')
  assert.equal(mine.arm, 'opus-low')
  assert.deepEqual(mine.overrides, { code: [{ model: 'claude-opus-5-5', effort: 'low' }], research: [{ model: 'claude-haiku-5-5' }] })
  assert.equal((await userOverrides(champions, flags, 'u2')).arm, undefined, 'otro usuario no la ve')
  assert.equal(await flags.mode('team.live', 'u1'), 'shadow', 'las banderas del usuario siguen')
  assert.equal((await flags.exportRolesTrial('u1'))?.arm, 'opus-low', 'se exporta con la cuenta')
  t += ROLES_TRIAL_MAX_MS + 1
  assert.equal(await flags.rolesTrial('u1'), undefined, 'caduca como mucho a las 72 h')
  assert.deepEqual((await userOverrides(champions, flags, 'u1')).overrides, champions.roles)
  await flags.setRolesTrial('u1', null)
  assert.equal(await flags.exportRolesTrial('u1'), undefined)
  await flags.eraseUser('u1')
  assert.equal(await flags.exportRolesTrial('u1'), undefined)
})

test('P26 · HTTP: leer campeones y prueba; solo el dueño la cambia y con papeles válidos', async t => {
  t.mock.method(Owner.prototype, 'require', async (token?: string) => {
    if (token !== 'alice') throw new Problem(403, 'Identidad requerida')
    return { uid: token, email: token + '@example.org' }
  })
  const app = createApp(loadConfig({ NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_AUTH_MODE: 'iap', NEXO_OWNER_IAP_AUDIENCE: 'test', NEXO_ALLOWED_EMAILS: 'alice@example.org' }))
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const call = (method: string, path: string, user?: string, body?: unknown) => fetch(base + '/v1/' + path, {
    method, headers: { ...(user ? { 'X-Goog-IAP-JWT-Assertion': user } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  try {
    assert.equal((await call('GET', 'me/roles')).status, 403)
    const empty = await (await call('GET', 'me/roles', 'alice')).json() as { champions: { measuredAt: null }; trial: null; effective: null }
    assert.deepEqual([empty.champions.measuredAt, empty.trial, empty.effective], [null, null, null])
    const roles = { code: [{ model: 'claude-opus-5-5', effort: 'xhigh' }] }
    assert.equal((await call('PUT', 'me/roles/trial', undefined, { arm: 'opus-xhigh', roles })).status, 403)
    assert.equal((await call('PUT', 'me/roles/trial', 'alice', { arm: 'opus-xhigh', roles: { code: [{ model: 'gemini-4-neon' }] } })).status, 400)
    assert.equal((await call('PUT', 'me/roles/trial', 'alice', { arm: 'Opus X', roles })).status, 400)
    assert.equal((await call('PUT', 'me/roles/trial', 'alice', { arm: 'opus-xhigh', roles, ttlHours: 100 })).status, 400)
    assert.equal((await call('PUT', 'me/roles/trial', 'alice', { arm: 'opus-xhigh', roles: { verify: [{ model: 'claude-opus-5-5' }] } })).status, 400)
    const put = await call('PUT', 'me/roles/trial', 'alice', { arm: 'opus-xhigh', roles })
    assert.equal(put.status, 200)
    const now = await (await call('GET', 'me/roles', 'alice')).json() as { trial: { arm: string; until: number }; effective: unknown }
    assert.equal(now.trial.arm, 'opus-xhigh')
    assert.ok(now.trial.until - Date.now() <= 12 * 3_600_000 + 5_000, '12 h por defecto')
    assert.deepEqual(now.effective, roles)
    assert.equal((await call('DELETE', 'me/roles/trial', 'alice')).status, 204)
    assert.equal(((await (await call('GET', 'me/roles', 'alice')).json()) as { trial: null }).trial, null)
  } finally { server.close() }
})
