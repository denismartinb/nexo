import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { matchMission } from '../../packages/contracts/src/router.ts'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { cleanTitle, CANDIDATE_WINDOW_MS, pushTurn, type Titler } from './mission-titles.ts'
import type { RunnerJobs } from './runner-jobs.ts'
import { RunnerService, runnerPublicMission, type DescribeHooks } from './runner-service.ts'

const config = loadConfig({ NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENGINE: 'runner',
  NPM_REGISTRY: 'https://nexo-agente-npm-proxy.nexo-agente-runner.svc.cluster.local:8443',
  NEXO_RUNNER_STORE_URL: 'https://nexo-agente-api.nexo-agente-runner.svc.cluster.local:8443' })
const jobs: RunnerJobs = { async enqueue() {}, async create() {}, async delete() { return true } }
const goal = (text: string) => ({ goal: text, quality: 'rapida' as const, attachments: [] })

/** Haiku simulado: devuelve el título pedido con su uso, como Vertex. */
function fakeHaiku(titles: Record<string, string>, calls: string[] = []): Titler {
  return { async title(text) {
    calls.push(text)
    const title = Object.entries(titles).find(([key]) => text.includes(key))?.[1]
    if (title === undefined) throw new Error('caído')
    return { title, model: 'claude-haiku-5-5', tokens: { inputTokens: 120, outputTokens: 8, cachedTokens: 0 }, costMicroCents: 1_600_000, latencyMs: 300 }
  } }
}

test('P13: el título se limpia o se rechaza', () => {
  assert.equal(cleanTitle('«Hoteles en Oviedo».'), 'Hoteles en Oviedo')
  assert.equal(cleanTitle('Título: informe de métricas de movistar.es\n\nExplicación…'), 'Informe de métricas de movistar.es')
  assert.equal(cleanTitle('**Webapp de gastos**'), 'Webapp de gastos')
  assert.equal(cleanTitle(''), undefined)
  assert.equal(cleanTitle('Lo siento, no puedo ayudar con eso'), undefined)
  assert.equal(cleanTitle('Una frase demasiado larga que no es un título de ninguna manera posible'), undefined)
  assert.equal(cleanTitle('Mira https://x.example'), undefined)
  assert.deepEqual(pushTurn(['a', 'b', 'c'], '  d  '), ['b', 'c', 'd'])
  assert.equal(pushTurn([], 'x'.repeat(500))[0].length, 300)
})

test('P13: título con Haiku al lanzar, una sola vez, con coste y sin embedding expuesto', async () => {
  const calls: string[] = []
  const describe: DescribeHooks = { titler: fakeHaiku({ Oviedo: '«Hoteles en Oviedo»' }, calls), titleModelUsable: async () => true,
    embed: async () => Array(256).fill(0.1), embedPaid: true }
  const runner = new RunnerService(config, jobs, () => 1_000_000, { describe })
  const uid = 'titles-owner'
  const m = await runner.create(uid, 'title-1', goal('Busca hoteles en Oviedo del 12 al 16 para 3 personas, menos de 100 € por noche y persona'))
  assert.equal(m.title.startsWith('Busca hoteles en Oviedo'), true)
  assert.equal(m.titleSource, 'goal')
  assert.equal(m.lastUserTurnAt, 1_000_000)
  await runner.start({ userId: uid, missionId: m.id, seq: 1 })
  const titled = (await runner.read(uid, m.id))!
  assert.equal(titled.title, 'Hoteles en Oviedo')
  assert.equal(titled.titleSource, 'generated')
  assert.equal(titled.embedding?.length, 256)
  assert.equal(titled.receipts?.['claude-haiku-5-5']?.calls, 1)
  assert.ok(titled.usage.costCents > 1.6 && titled.usage.costCents < 1.7, 'título (1,6 ¢) más embedding')
  // No vuelve a llamar en lanzamientos posteriores ni al pedir candidatas.
  await runner.start({ userId: uid, missionId: m.id, seq: 1 })
  await runner.candidates(uid)
  assert.equal(calls.length, 1)
  const exposed = runnerPublicMission(titled) as Record<string, unknown>
  assert.equal(exposed.embedding, undefined)
  assert.equal(exposed.recentTurns, undefined)
})

test('P13: sin Haiku disponible o con Haiku caído se queda el provisional y no cuenta como título', async () => {
  const calls: string[] = []
  const off = new RunnerService(config, jobs, () => 5, { describe: { titler: fakeHaiku({ x: 'X' }, calls), titleModelUsable: async () => false } })
  const a = await off.create('u-off', 'off-1', goal('Informe de métricas de movistar.es cada mañana'))
  await off.start({ userId: 'u-off', missionId: a.id, seq: 1 })
  assert.equal(calls.length, 0, 'la lista permitida manda')
  assert.equal((await off.read('u-off', a.id))!.titleSource, 'goal')
  const [candidate] = await off.candidates('u-off')
  assert.equal(candidate.title, undefined, 'el enrutador no usa títulos provisionales')
  assert.equal(candidate.displayTitle, 'Informe de métricas de movistar.es cada mañana')

  const down = new RunnerService(config, jobs, () => 5, { describe: { titler: fakeHaiku({}), titleModelUsable: async () => true } })
  const b = await down.create('u-down', 'down-1', goal('Hazme una webapp de gastos'))
  await down.start({ userId: 'u-down', missionId: b.id, seq: 1 })
  const after = (await down.read('u-down', b.id))!
  assert.equal(after.titleSource, 'goal')
  assert.equal(after.title, 'Hazme una webapp de gastos')
  assert.equal(after.usage.costCents, 0)
})

test('P13: candidatas con turnos recientes, pregunta abierta, rutinas y ventana de 14 días', async () => {
  let now = Date.parse('2026-12-08T09:00:00Z')
  const titles = { Oviedo: 'Hoteles en Oviedo', gastos: 'Webapp de gastos', Lisboa: 'Viaje a Lisboa' }
  const runner = new RunnerService(config, jobs, () => now, { describe: { titler: fakeHaiku(titles), titleModelUsable: async () => true } })
  const uid = 'cand-owner'
  const old = await runner.create(uid, 'c-old', goal('Organiza el viaje a Lisboa'))
  now += 15 * 86_400_000
  const hotel = await runner.create(uid, 'c-hotel', goal('Busca hoteles en Oviedo del 12 al 16'))
  now += 60_000
  const app = await runner.create(uid, 'c-app', goal('Crea una webapp de gastos'))
  await runner.create(uid, 'c-routine-run', goal('Informe diario'), 'routine')
  // Sin lanzar: las candidatas rellenan el título que falta.
  now += 60_000
  await runner.message(uid, hotel.id, { text: 'Y si somos 4?', attachments: [] })
  const wakeAt = now
  now += 3_600_000
  // Un despertar o un hito no cambian lastUserTurnAt.
  await runner.change(uid, hotel.id, async (_tx, m) => { m.updatedAt = now })
  // Pregunta abierta en la app.
  await runner.change(uid, app.id, async (tx, m, path, at) => runner.openAttention(tx, path, m, at, {
    id: 'ask-1', missionId: app.id, kind: 'decision', title: '¿En qué moneda llevas los gastos?', state: 'open', createdAt: at,
    options: [{ id: 'eur', label: 'Euros', style: 'primary' }] } as any))
  const rows = await runner.candidates(uid, [{ id: 'r1', userId: uid, title: 'Informe de métricas', goal: 'Mide movistar.es', active: true, createdAt: now - 1000 },
    { id: 'r2', userId: 'otro', title: 'Ajena', goal: 'x', active: true, createdAt: now }])
  assert.deepEqual(rows.map(r => r.id).sort(), [app.id, hotel.id, 'r1'].sort(), 'ni la vieja de 15 días, ni ejecuciones de rutina, ni rutinas ajenas')
  assert.ok(old.id)
  const h = rows.find(r => r.id === hotel.id)!
  assert.equal(h.title, 'Hoteles en Oviedo')
  assert.deepEqual(h.recentTurns, ['Y si somos 4?'])
  assert.equal(h.lastUserTurnAt, wakeAt)
  assert.equal(h.continuable, true)
  const a = rows.find(r => r.id === app.id)!
  assert.equal(a.pendingQuestion, '¿En qué moneda llevas los gastos?')
  assert.equal(a.state, 'waiting_user')
  const r = rows.find(row => row.id === 'r1')!
  assert.equal(r.kind, 'routine')
  assert.equal(r.state, 'scheduled')
  // El contrato del enrutador las acepta tal cual: «y si somos 4?» sigue en los hoteles.
  assert.equal(matchMission('Y si somos 5?', rows, now).kind, 'continue')
  assert.equal((matchMission('Y si somos 5?', rows, now) as { id: string }).id, hotel.id)
  // Cancelada: no admite turnos.
  await runner.control(uid, hotel.id, 'cancel')
  assert.equal((await runner.candidates(uid)).find(row => row.id === hotel.id)!.continuable, false)
  assert.ok(CANDIDATE_WINDOW_MS === 14 * 86_400_000)
})

test('P13: GET /v1/route/candidates responde sin embeddings', async () => {
  const server = createApp(config).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  try {
    const created = await fetch(base + '/v1/missions', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'route-candidates-http' },
      body: JSON.stringify(goal('Busca hoteles en Oviedo para el puente')) })
    assert.equal(created.status, 202)
    const { id } = await created.json()
    const body = await (await fetch(base + '/v1/route/candidates')).json()
    const row = body.candidates.find((r: { id: string }) => r.id === id)
    assert.equal(row.embedding, undefined)
    assert.equal(row.hasEmbedding, true)
    assert.equal(row.titleSource, 'generated')
    assert.equal(row.title, 'Hoteles Oviedo puente')
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
})

test('P13: la puerta de la API exige lista permitida, manda modelo y esfuerzo y cobra con la tabla única', async () => {
  const sent: any[] = []
  const auth = { async getClient() { return { async request(options: any) {
    sent.push(options)
    return { data: { content: [{ type: 'text', text: 'Hoteles en Oviedo' }], stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 6 } } }
  } } } } as any
  const { ApiModelGate, ModelUnavailable } = await import('./model-gate.ts')
  const { HaikuTitler } = await import('./mission-titles.ts')
  const closed = new ApiModelGate('p', { available: async () => ['claude-opus-5-5'], auth })
  await assert.rejects(() => new HaikuTitler(closed).title('x'), ModelUnavailable)
  assert.equal(sent.length, 0)
  const gate = new ApiModelGate('p', { available: async () => ['claude-haiku-5-5'], auth })
  const result = await new HaikuTitler(gate).title('Busca hoteles en Oviedo')
  assert.equal(sent[0].data.output_config.effort, 'low')
  assert.match(sent[0].url, /claude-haiku-5-5:rawPredict$/)
  assert.match(sent[0].data.messages[0].content, /<encargo>\nBusca hoteles en Oviedo\n<\/encargo>/)
  assert.equal(result.title, 'Hoteles en Oviedo')
  assert.equal(result.costMicroCents, 1300, '100 × 10 + 6 × 50 céntimos por millón')
  await assert.rejects(() => gate.claude({ model: 'gemini-4-carbon', effort: 'low', system: '', user: '', maxTokens: 1, timeoutMs: 1, purpose: 't' }), ModelUnavailable)
})

test('línea base M3-d: escribir con una pregunta abierta la responde y relanza la misión', async () => {
  const launches: number[] = []
  const runner = new RunnerService(config, { async enqueue(l) { launches.push(l.seq) }, async create() {}, async delete() { return true } }, () => 10)
  const uid = 'reply-owner'
  const m = await runner.create(uid, 'reply-1', goal('Busca hoteles en Oviedo'))
  await runner.start({ userId: uid, missionId: m.id, seq: 1 })
  await runner.change(uid, m.id, async (tx, mission, path, at) => runner.openAttention(tx, path, mission, at, {
    id: 'ask-hotel', missionId: m.id, kind: 'decision', title: '¿Cuál prefieres?', state: 'open', createdAt: at,
    options: [{ id: '1', label: 'La Lumbre', style: 'primary' }, { id: '2', label: 'Brisa', style: 'secondary' }] } as any))
  await runner.message(uid, m.id, { text: '¿Y si somos 4 y subimos a 120 €?', attachments: [] })
  const after = (await runner.read(uid, m.id))!
  assert.equal(after.state, 'queued')
  assert.equal(after.attentionCount, 0)
  const item = await runner.store.get<any>(runner.store.mission(uid, m.id) + '/attention/ask-hotel')
  assert.equal(item.state, 'resolved')
  assert.equal(item.resolution.choice, 'reply')
  assert.deepEqual(launches, [1, 2])
})
