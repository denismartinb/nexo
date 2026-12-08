import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { inputHash, profileWithModel, PROFILE_JSON_SCHEMA, route, RouteCache } from './route.ts'
import type { CandidateSummary } from './mission-titles.ts'

const now = Date.parse('2026-12-08T10:00:00Z')
const hotel: CandidateSummary = { kind: 'mission', id: 'hot', goal: 'Busca hoteles en el centro de Oviedo del 12 al 16 para 3 personas', title: 'Hoteles en Oviedo',
  displayTitle: 'Hoteles en Oviedo', recentTurns: [], state: 'done', lastUserTurnAt: now - 3_600_000, continuable: true }

test('P14: sin candidatas no llama a nada; con ellas, perfil y embedding en paralelo y matchMission', async () => {
  let calls = 0
  const deps = { profile: async () => { calls++; return { source: 'model' as const, ...profileShapeOf('list') } }, embed: async () => { calls++; return [1, 0] } }
  const empty = await route('Busca hoteles en Gijón', [], now, deps)
  assert.equal(empty.outcome, 'no_candidates')
  assert.equal(empty.decision.kind, 'new')
  assert.equal(calls, 0, 'E-H4: Inicio sin misiones no enruta')
  const follow = await route('Y si somos 4?', [hotel], now, deps)
  assert.equal(follow.outcome, 'matched')
  assert.deepEqual([follow.decision.kind, (follow.decision as { id: string }).id], ['continue', 'hot'])
  assert.equal(follow.profile.source, 'model')
  assert.equal(follow.embedding, true)
  assert.equal(calls, 2)
})

test('P14: si algo tarda, «nueva»; si el perfil falla, la pista instantánea', async () => {
  const slow = await route('Y si somos 4?', [hotel], now, { embed: () => new Promise(resolve => setTimeout(() => resolve([1]), 500)), deadlineMs: 30 })
  assert.equal(slow.outcome, 'timeout')
  assert.equal(slow.decision.kind, 'new')
  const failing = await route('Y si somos 4?', [hotel], now, { profile: async () => { throw new Error('400') } })
  assert.equal(failing.profile.source, 'heuristic')
  assert.equal(failing.decision.kind, 'continue')
})

test('P14: el perfil de Haiku va con salida estructurada, esfuerzo low, y se valida', async () => {
  const sent: any[] = []
  const gate = { async claude(call: any) {
    sent.push(call)
    return { text: JSON.stringify({ ...profileShapeOf('email'), emailToSelf: true }), model: 'claude-haiku-5-5', tokens: { inputTokens: 1, outputTokens: 1, cachedTokens: 0 }, costMicroCents: 1, latencyMs: 1 }
  } } as any
  const p = await profileWithModel(gate, 'Envíame un email cada mañana')
  assert.equal(p.source, 'model')
  assert.equal(p.emailToSelf, true)
  assert.equal(sent[0].model, 'claude-haiku-5-5')
  assert.equal(sent[0].effort, 'low')
  assert.equal(sent[0].schema, PROFILE_JSON_SCHEMA)
  assert.equal(PROFILE_JSON_SCHEMA.additionalProperties, false)
  const bad = { async claude() { return { text: '{"deliverable":"poema"}' } } } as any
  await assert.rejects(() => profileWithModel(bad, 'x'))
})

test('P14: idempotencia y registro sin el texto', () => {
  const cache = new RouteCache(1_000, 2)
  const value = { decision: { kind: 'new' as const, why: '' }, profile: { source: 'heuristic' } as any, outcome: 'matched' as const, candidates: 0, embedding: false, latencyMs: 1 }
  cache.set('u', 'k1', value, 0)
  assert.equal(cache.get('u', 'k1', 500), value)
  assert.equal(cache.get('u', 'k1', 1_500), undefined)
  assert.equal(cache.get('otro', 'k1', 500), undefined)
  assert.equal(inputHash('u', 'Hoteles en Oviedo').length, 24)
  assert.equal(inputHash('u', 'Hoteles en Oviedo'), inputHash('u', '  hoteles en oviedo '))
})

async function withApp(env: Record<string, string>, work: (base: string, logs: any[]) => Promise<void>) {
  const config = loadConfig({ NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENGINE: 'runner',
    NPM_REGISTRY: 'https://nexo-agente-npm-proxy.nexo-agente-runner.svc.cluster.local:8443',
    NEXO_RUNNER_STORE_URL: 'https://nexo-agente-api.nexo-agente-runner.svc.cluster.local:8443', ...env })
  const logs: any[] = []
  const original = console.log
  console.log = (line: unknown, ...rest: unknown[]) => {
    if (typeof line === 'string' && line.startsWith('{"event":"router.')) logs.push(JSON.parse(line))
    else original(line, ...rest)
  }
  const server = createApp(config).listen(0, '127.0.0.1')
  await once(server, 'listening')
  try { await work('http://127.0.0.1:' + (server.address() as { port: number }).port, logs) }
  finally { console.log = original; await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
}
const post = (base: string, path: string, body: unknown, key: string) => fetch(base + path, { method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(body) })

test('P14: /v1/route apagado no calcula; en sombra decide, lo registra sin texto y no pide aplicarlo', async () => {
  await withApp({}, async base => {
    const off = await (await post(base, '/v1/route', { text: 'Y si somos 4?' }, 'route-off-0001')).json()
    assert.equal(off.outcome, 'off')
    assert.equal(off.apply, false)
  })
  await withApp({ NEXO_FLAGS: 'router.shadow=shadow' }, async (base, logs) => {
    const first = await post(base, '/v1/missions', { goal: 'Busca hoteles en el centro de Oviedo del 12 al 16 para 3 personas', quality: 'rapida' }, 'route-mission-0001')
    assert.equal(first.status, 202)
    const created = await first.json()
    // La creación en sombra registra su decisión: era la primera, así que «nueva» sin candidatas.
    const onCreate = logs.find(l => l.event === 'router.match' && l.createdMissionId === created.id)
    assert.ok(onCreate)
    assert.equal(onCreate.applied, false)
    assert.equal(onCreate.decision.kind, 'new')
    assert.equal(JSON.stringify(onCreate).includes('Oviedo'), false, 'nunca el texto')
    const answer = await (await post(base, '/v1/route', { text: 'Y si somos 4?' }, 'route-shadow-0001')).json()
    assert.equal(answer.apply, false)
    assert.equal(answer.decision.kind, 'continue')
    assert.equal(answer.decision.id, created.id)
    // Misma clave: misma decisión, sin volver a registrar.
    const before = logs.length
    const again = await (await post(base, '/v1/route', { text: 'Y si somos 4?' }, 'route-shadow-0001')).json()
    assert.deepEqual(again.decision, answer.decision)
    assert.equal(logs.length, before)
    // Un seguimiento creado como misión nueva en sombra: se registra «continue» y se crea igual.
    const second = await post(base, '/v1/missions', { goal: 'Y si somos 4?', quality: 'rapida' }, 'route-mission-0002')
    assert.equal(second.status, 202)
    const made = await second.json()
    assert.notEqual(made.id, created.id)
    const shadow = logs.find(l => l.event === 'router.match' && l.createdMissionId === made.id)
    assert.equal(shadow.decision.kind, 'continue')
    assert.equal(shadow.decision.id, created.id)
  })
})

function profileShapeOf(deliverable: string) {
  return { deliverable, recurring: false, web: 'none', software: 'none', design: false, structuredData: false, metrics: false, emailToSelf: false,
    emailToOthers: false, readsMailbox: false, usesCalendar: false, action: false, constraints: 0, complexity: 1 } as any
}
