// P27 · Equipo en pantalla y Calidad: coste por el modelo que respondió, ruta del equipo detrás de `team.ui` y modelo de
// la misión según Ajustes › Calidad.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { DEV19_AVAILABLE, planTeam, teamManifest, type ModelId } from '../../packages/contracts/src/router.ts'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { Flags, MemoryFlagBackend } from './flags.ts'
import { Problem } from './mission.ts'
import { respondedModel } from './model-calls.ts'
import { Owner } from './owner.ts'
import { billedModel } from './routes/runner.ts'
import type { RunnerJobs } from './runner-jobs.ts'
import { RunnerService } from './runner-service.ts'
import { createServices } from './services.ts'
import { asUser } from './user-context.ts'

const availability = (models: ModelId[]) => ({ available: async () => models }) as never

test('P27: cada llamada se cobra con el precio del modelo que respondió, si el broker podía usarlo', async () => {
  assert.equal(respondedModel('claude-haiku-5-5'), 'claude-haiku-5-5')
  assert.equal(respondedModel('claude-haiku-5-5@20261001'), 'claude-haiku-5-5')
  assert.equal(respondedModel('gpt-x'), undefined)
  const flags = new Flags(new MemoryFlagBackend(), {})
  assert.equal(await billedModel(flags, availability([...DEV19_AVAILABLE]), 'u1', 'claude-haiku-5-5'), undefined, 'broker.multi apagada: el de la misión')
  await flags.set('broker.multi', 'on', { userId: 'u1' })
  assert.equal(await billedModel(flags, availability([...DEV19_AVAILABLE]), 'u1', 'claude-haiku-5-5'), 'claude-haiku-5-5')
  assert.equal(await billedModel(flags, availability(['claude-opus-5-5']), 'u1', 'claude-haiku-5-5'), undefined, 'fuera de la lista permitida')

  const config = loadConfig({ NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory', NEXO_ENGINE: 'runner',
    NPM_REGISTRY: 'https://nexo-agente-npm-proxy.nexo-agente-runner.svc.cluster.local:8443',
    NEXO_RUNNER_STORE_URL: 'https://nexo-agente-api.nexo-agente-runner.svc.cluster.local:8443' })
  const jobs: RunnerJobs = { async enqueue() {}, async create() {}, async delete() { return true } }
  const runner = new RunnerService(config, jobs)
  const mission = await runner.create('u1', 'p27-cobro', { goal: 'Busca hoteles en Oviedo', quality: 'maxima', attachments: [] })
  await runner.start({ userId: 'u1', missionId: mission.id, seq: 1 })
  const token = (await runner.read('u1', mission.id))!.jobToken!
  const tokens = { inputTokens: 100_000, outputTokens: 10_000, cachedTokens: 0 }
  await runner.recordTurn({ userId: 'u1', missionId: mission.id, seq: 1 }, token, 't1', tokens, { effort: 'medium', model: 'claude-haiku-5-5' }, 'claude-haiku-5-5')
  await runner.recordTurn({ userId: 'u1', missionId: mission.id, seq: 1 }, token, 't2', tokens, { effort: 'medium', model: 'claude-haiku-5-5' })
  const stored = (await runner.read('u1', mission.id))!
  assert.deepEqual(Object.keys(stored.receipts ?? {}).sort(), [stored.model, 'claude-haiku-5-5'].sort())
  assert.ok(stored.receipts!['claude-haiku-5-5'].costMicroCents < stored.receipts![stored.model].costMicroCents / 10, 'Haiku con su precio, no con el de la misión')
})

test('P27 · HTTP: Ver progreso › Equipo solo con `team.ui`; la Calidad elige el modelo de la misión', async t => {
  t.mock.method(Owner.prototype, 'require', async (token?: string) => {
    if (token !== 'alice') throw new Problem(403, 'Identidad requerida')
    return { uid: token, email: token + '@example.org' }
  })
  const config = loadConfig({ NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_AUTH_MODE: 'iap', NEXO_OWNER_IAP_AUDIENCE: 'test', NEXO_ALLOWED_EMAILS: 'alice@example.org',
    NEXO_ENGINE: 'runner', NPM_REGISTRY: 'https://nexo-agente-npm-proxy.nexo-agente-runner.svc.cluster.local:8443',
    NEXO_RUNNER_STORE_URL: 'https://nexo-agente-api.nexo-agente-runner.svc.cluster.local:8443' })
  const services = createServices(config)
  const app = createApp(config, undefined, services)
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => fetch(base + '/v1/' + path, {
    method, headers: { 'X-Goog-IAP-JWT-Assertion': 'alice', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  try {
    const created = await call('POST', 'missions', { goal: 'Busca hoteles del 12 al 16 en el centro de Oviedo para 3 personas por menos de 100 € por noche y persona' }, { 'Idempotency-Key': 'prueba-equipo-p27-1' })
    assert.equal(created.status, 202)
    const { id } = await created.json() as { id: string }
    assert.equal((await call('GET', `missions/${id}/team`)).status, 404, 'sin team.ui no existe')
    assert.equal((await call('PATCH', 'flags', { name: 'team.ui', mode: 'on' })).status, 200)
    const runner = services.runner!
    const stored = (await runner.read('alice', id))!
    stored.team = teamManifest(planTeam(stored.goal, { available: [...DEV19_AVAILABLE] }))
    stored.team.phases[0].state = 'done'
    await runner.store.change(async tx => { tx.set(runner.store.mission('alice', id), stored) })
    const view = await (await call('GET', `missions/${id}/team`)).json() as { rows: { title: string; model: string; state: string }[]; byModel: unknown[] }
    assert.equal(view.rows.length, stored.team.phases.length)
    assert.equal(view.rows[0].state, 'hecho')
    assert.ok(view.rows.every(r => !/claude-|gemini-/.test(r.model)), 'etiquetas humanas, nunca ids')
    // Calidad: Ahorro ⇒ la misión nueva va con el ejecutor más fuerte por debajo del techo (aquí, guion: todos disponibles ⇒ Sonnet).
    assert.equal((await call('PATCH', 'me/settings', { teamQuality: 'ahorro' })).status, 200)
    const cheap = await (await call('POST', 'missions', { goal: 'Analiza estos números y dime la media' }, { 'Idempotency-Key': 'prueba-equipo-p27-2' })).json() as { id: string }
    assert.equal((await runner.read('alice', cheap.id))!.quality, 'equilibrada')
    assert.equal((await call('PATCH', 'me/settings', { teamQuality: 'maxima' })).status, 200)
    const top = await (await call('POST', 'missions', { goal: 'Analiza estos números y dime la media' }, { 'Idempotency-Key': 'prueba-equipo-p27-3' })).json() as { id: string }
    assert.equal((await runner.read('alice', top.id))!.quality, 'maxima')
    assert.equal((await call('PATCH', 'me/settings', { teamQuality: 'regular' })).status, 400)
    // El estado del Runner lleva la Calidad para el equipo.
    const quality = await asUser({ uid: 'alice', email: '' }, () => services.teamQualityFor('alice'))
    assert.equal(quality, 'maxima')
  } finally { server.close() }
})
