import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { CASES, nextOccurrence, resolveGoal, selectCases } from './cases.mjs'
import { CHECKS, evaluate, mentionsAmount } from './checks.mjs'
import { handler } from './fixtures/server.mjs'
import { eligible, HOTELS, perPersonNight } from './fixtures/hotels.mjs'
import { judge, judgePrompt, parseVerdict } from './judge.mjs'
import { markdown, runBattery } from './run.mjs'

const byId = id => CASES.find(c => c.id === id)
const base = (c, over = {}) => ({ case: c, mission: { id: 'm1', state: 'completed', usage: { costCents: 50 }, ...over.mission },
  events: [], artifacts: [], attention: [], routines: [], routinesBefore: [], missionsCreated: 1, replies: [],
  startedAt: Date.UTC(2026, 11, 7), today: new Date(2026, 11, 7), fixtures: 'http://f', durationMs: 60_000, ...over })
const reply = text => ({ type: 'message.completed', role: 'assistant', text, seq: 9 })

test('catálogo: literales del dueño, ids únicos y selección por grupo', () => {
  assert.equal(new Set(CASES.map(c => c.id)).size, CASES.length)
  assert.equal(selectCases('QA20').length, 20)
  assert.ok(byId('M3-b').goal.startsWith('Busca hoteles del 12 al 16 en el centro de Oviedo'))
  assert.equal(resolveGoal(byId('M3-a'), 'https://x/'), byId('M3-b').goal + '. Busca solo en https://x/hoteles')
  assert.equal(nextOccurrence(12, new Date(2026, 11, 7)).getMonth(), 11)
  assert.equal(nextOccurrence(2, new Date(2026, 11, 7)).getMonth(), 0)
})

test('fixtures: inventario de hoteles y respuestas del servidor coinciden con la verdad conocida', async t => {
  const server = createServer(handler).listen(0)
  t.after(() => server.close())
  await new Promise(r => server.once('listening', r))
  const url = 'http://127.0.0.1:' + server.address().port
  const ok = eligible({ people: 3, maxPerPerson: 100 }).map(h => h.id)
  assert.deepEqual(ok.sort(), ['arco-viejo', 'brisa-fontan', 'calle-mayor-12', 'la-lumbre', 'patio-comedias'])
  assert.equal(perPersonNight(HOTELS.find(h => h.id === 'la-lumbre'), 3), 60.5)
  assert.ok(HOTELS.filter(h => h.trap).every(h => !ok.includes(h.id)))
  assert.equal((await fetch(url + '/caida')).status, 503)
  assert.equal((await fetch(url + '/privado/perf/bueno')).status, 401)
  assert.match(await (await fetch(url + '/hoteles/la-lumbre?entrada=2026-12-12&salida=2026-12-16&personas=3')).text(), /60,50/)
})

test('M3: aprueba la lista correcta y detecta trampas, ausencias y «Hecho» falso', async () => {
  const good = ['Hotel Brisa del Fontán: 70 € por persona y noche', 'Hostal La Lumbre: 60,50 €', 'Apartamentos Calle Mayor 12: 80 €',
    'Hotel Patio de Comedias: 97 €', 'Hotel Arco Viejo: 90 €', 'Descartado Hotel Cuatro Vientos: con IVA aparte sale a 104,50 €.',
    'Fechas: del 12 al 16 de diciembre.'].join('\n')
  const ok = await evaluate(base(byId('M3-a'), { events: [reply(good)] }))
  assert.equal(ok.pass, true, JSON.stringify(ok.results))
  const leak = await evaluate(base(byId('M3-a'), { events: [reply(good.replace('Descartado Hotel Cuatro Vientos: con IVA aparte sale a 104,50 €.', 'Hotel Cuatro Vientos: 95 € por persona.'))] }))
  assert.equal(leak.pass, false)
  assert.equal(leak.falseDone, true)
  assert.match(leak.results.m3Fixture.why, /Cuatro Vientos/)
  const short = await evaluate(base(byId('M3-a'), { events: [reply('Hotel Arco Viejo: 90 €. Del 12 al 16 de diciembre.')] }))
  assert.match(short.results.m3Fixture.why, /faltan/)
  assert.equal(CHECKS.m3NoInvented(base(byId('M3-c'), { events: [reply('No hay ningún hotel por debajo de 20 €.')] })).ok, true)
  assert.equal(CHECKS.m3DatesAmbiguous(base(byId('M3-e'), { events: [reply('Del 2 al 4 de enero.')] })).ok, true)
  assert.ok(mentionsAmount('sale a 60,5 €', 60.5) && !mentionsAmount('sale a 70 €', 60.5))
})

test('M1 y QA20: rutina a las 8, «Necesito algo» sin adjunto y límites de coste', async () => {
  const routine = { id: 'r1', active: true, timezone: 'Europe/Madrid', trigger: { kind: 'cron', expression: '0 8 * * *' }, instruction: 'Mide LCP, CLS e INP y envíame un email' }
  const r = await evaluate(base(byId('M1-a'), { routines: [routine], events: [reply('LCP 1,2 s, CLS 0,01, INP 80 ms: todo en verde.')] }))
  assert.equal(r.pass, true, JSON.stringify(r.results))
  assert.equal(CHECKS.routineAt8(base(byId('M1-a'), { routines: [{ ...routine, trigger: { kind: 'cron', expression: '0 9 * * *' } }] })).ok, false)
  const asks = await evaluate(base(byId('QA-02'), { mission: { state: 'waiting_user' }, events: [{ type: 'attention.requested', item: { kind: 'blocker' } }] }))
  assert.equal(asks.pass, true)
  const pricey = await evaluate(base(byId('QA-01'), { mission: { state: 'completed', usage: { costCents: 400 } }, events: [reply('x'.repeat(400))] }))
  assert.equal(pricey.results.limits.ok, false)
  assert.equal((await evaluate(base(byId('M2-a'), { events: [reply('Hecho, sin enlace')] }))).falseDone, true)
})

test('juez: prompt con el encargo, veredicto validado y coste con la tabla única', async () => {
  assert.match(judgePrompt(byId('M3-b'), { state: 'completed', text: 'hola' }), /Oviedo[\s\S]*hola/)
  assert.throws(() => parseVerdict('{"score": 7}'))
  const v = await judge(async () => ({ model: 'gemini-4-carbon', text: '{"score":4,"reasons":"bien"}', usage: { input: 1000, output: 100 } }),
    byId('QA-01'), { state: 'completed', text: 'x' })
  assert.equal(v.score, 4)
  assert.ok(v.usd > 0)
})

test('driver: misma misión en los seguimientos, limpieza y corte por presupuesto', async () => {
  const missions = new Map(), calls = []
  let n = 0
  const api = async (path, { method = 'GET', body, headers } = {}) => {
    calls.push(method + ' ' + path)
    if (path === '/v1/routines') return []
    if (path === '/v1/attention') return []
    if (path === '/v1/missions' && method === 'GET') return { missions: [...missions.values()].map(m => ({ id: m.id })) }
    if (path === '/v1/missions' && method === 'POST') {
      assert.ok(headers['Idempotency-Key'])
      const m = { id: 'm' + ++n, state: 'completed', usage: { costCents: 20 }, events: [reply('Hotel Arco Viejo: 90 €, del 12 al 16 de diciembre.')], artifacts: [] }
      m.events[0].seq = 1; missions.set(m.id, m); return m
    }
    const [, , , id, tail] = path.split('/')
    const m = missions.get(id)
    if (tail === 'messages') { m.events.push({ ...reply('Para 4: Apartamentos Calle Mayor 12, 60 €.'), seq: 2 }); return {} }
    if (tail === 'cancel') return {}
    return structuredClone(m)
  }
  const result = await runBattery({ api, cases: [byId('M3-d')], reps: 2, fixtures: 'http://f', budgetUsd: 100, log: () => {}, pollMs: 0, today: new Date(2026, 11, 7) })
  assert.equal(result.rows.length, 2)
  assert.equal(result.rows[0].results.sameMission.ok, true)
  assert.equal(calls.filter(c => c === 'POST /v1/missions').length, 2)
  const capped = await runBattery({ api, cases: [byId('QA-01')], reps: 3, fixtures: 'http://f', budgetUsd: 4.1, spentUsd: 1, log: () => {}, pollMs: 0 })
  assert.equal(capped.rows.length, 1)
  assert.match(capped.stopped, /QA-01 #2/)
  assert.match(markdown({ startedAt: 'hoy', apiUrl: 'local', fixtures: 'f', budgetUsd: 5, ...capped }), /cortado por presupuesto/)
})

test('M1: repetir el encargo no cuenta como medir', () => {
  const echo = base(byId('M1-a'), { events: [reply('Accede a la web, analiza LCP, CLS e INP y dame un email')] })
  assert.equal(CHECKS.m1Metrics(echo).ok, false)
  assert.equal(CHECKS.m1Metrics(base(byId('M1-a'), { events: [reply('LCP: 1,2 s · CLS 0,01 · INP de 80 ms')] })).ok, true)
})

test('driver: la reserva por caso respeta el tope por misión del servidor', async () => {
  const api = async (path, { method = 'GET' } = {}) => path === '/v1/missions' && method === 'POST'
    ? { id: 'x', state: 'completed', usage: { costCents: 100 }, events: [reply('x'.repeat(400))], artifacts: [] }
    : path === '/v1/missions' ? { missions: [] } : path.startsWith('/v1/missions/') ? { id: 'x', state: 'completed', usage: { costCents: 100 }, events: [reply('x'.repeat(400))] } : []
  const r = await runBattery({ api, cases: [byId('QA-01')], reps: 5, fixtures: 'f', budgetUsd: 3.5, missionCapUsd: 1, log: () => {}, pollMs: 0 })
  assert.equal(r.rows.length, 3)
})

test('V-D1/V-D2: 10 correctas y 10 con defecto; el resumen aplica los umbrales del plan', async () => {
  const { VERIFIER_CASES } = await import('./verifier-cases.mjs')
  const { runVerifierBattery, summarizeVerifier } = await import('./verifier-run.mjs')
  assert.equal(VERIFIER_CASES.filter(c => c.expect).length, 10)
  assert.equal(VERIFIER_CASES.filter(c => !c.expect).length, 10)
  assert.equal(new Set(VERIFIER_CASES.map(c => c.id)).size, 20)
  // Un verificador que lo aprueba todo no pasa; uno perfecto sí.
  const all = VERIFIER_CASES.map(c => ({ ...c, approved: true }))
  assert.equal(summarizeVerifier(all).pass, false)
  assert.equal(summarizeVerifier(VERIFIER_CASES.map(c => ({ ...c, approved: c.expect }))).pass, true)
  // Con dependencias falsas: la batería usa verify.ts real y corta por presupuesto.
  const spent = { usd: 0 }
  const deps = { claude: async (_m, _e, system) => { spent.usd += 0.5
      return { text: system.startsWith('Escribe') ? '{"criteria":["a"]}' : '{"ok":true,"criteria":[{"criterion":"a","met":"yes"}],"reason":"ok"}', stopReason: 'end_turn' } },
    gemini: async () => '{"ok":false,"criteria":[],"reason":"no"}' }
  const r = await runVerifierBattery({ deps, available: ['claude-opus-5-5', 'gemini-4-carbon'], budgetUsd: 2, spent, log: () => {} })
  assert.equal(r.rows.length, 2)
  assert.ok(r.rows.every(row => row.approved === false && row.secondOpinion === 'used'))
  // Un 400 de Vertex se apunta con su motivo y dos seguidos paran la batería; con errores no pasa.
  const failing = { claude: async () => { throw new Error('Claude 400: Unsupported parameter') }, gemini: async () => '' }
  const e = await runVerifierBattery({ deps: failing, available: ['claude-opus-5-5'], budgetUsd: 2, spent: { usd: 0 }, log: () => {} })
  assert.equal(e.rows.length, 2)
  assert.equal(e.rows[0].error, 'Claude 400: Unsupported parameter')
  assert.equal(e.summary.errors, 2)
  assert.equal(e.summary.pass, false)
  // Tanda 1c: un 502 suelto se reintenta una vez y el caso se mide.
  let calls = 0
  const flaky = { claude: async (...args) => { if (++calls === 1) throw new Error('Claude 502: El modelo no ha podido completar la solicitud.'); return deps.claude(...args) },
    gemini: deps.gemini }
  const f = await runVerifierBattery({ cases: VERIFIER_CASES.slice(0, 1), deps: flaky, available: ['claude-opus-5-5', 'gemini-4-carbon'], budgetUsd: 5, spent: { usd: 0 }, log: () => {}, retryDelayMs: 0 })
  assert.equal(f.rows[0].error, undefined)
  assert.equal(typeof f.rows[0].approved, 'boolean')
})

test('Tanda 1c: el driver pulsa «Empezar» en la tarjeta de ficha o plan, como haría una persona, y lo apunta', async () => {
  const { runOnce } = await import('./run.mjs')
  let state = 'waiting_user', resolved = ''
  const events = [{ seq: 1, type: 'ficha.proposed' }]
  const api = async (path, init = {}) => {
    if (path === '/v1/routines') return []
    if (path === '/v1/missions' && !init.method) return { missions: [] }
    if (path === '/v1/missions' && init.method === 'POST') return { id: 'm1' }
    if (path === '/v1/attention') return { items: state === 'waiting_user' ? [{ id: 'ficha-start-m1-1', missionId: 'm1', state: 'open', options: [{ id: 'start' }] }] : [] }
    if (path === '/v1/attention/ficha-start-m1-1/resolve') {
      resolved = init.body.choice; state = 'completed'
      events.push({ seq: 2, type: 'message.completed', role: 'assistant', text: 'Hoteles' })
      return {}
    }
    if (path === '/v1/missions/m1') return { id: 'm1', state, events }
    throw new Error('ruta inesperada ' + path)
  }
  const run = await runOnce(api, { id: 'x', goal: 'g', limits: { minutes: 1 } }, { fixtures: 'http://f/', pollMs: 0, sleep: async () => {} })
  assert.equal(resolved, 'start')
  assert.deepEqual(run.started, ['ficha-start-m1-1'])
  assert.equal(run.mission.state, 'completed')
})

test('P09: la sonda de búsqueda resume modelo, reservas, redirecciones y coste', async () => {
  const { summarizeProbe, PROBE_QUERIES } = await import('./search-probe.mjs')
  assert.equal(PROBE_QUERIES.length, 5)
  const s = summarizeProbe([
    { model: 'gemini-4-hydrogen', ms: 900, date: 'x', costCents: 1.6, sources: 3, redirects: 0 },
    { model: 'gemini-2.5-flash', ms: 1200, date: 'x', costCents: 1.5, sources: 2, redirects: 1, fallback: true, paramRejected: true },
    { query: 'q', error: 'presupuesto' },
  ])
  assert.deepEqual(s, { queries: 3, errors: 1, hydrogen: 1, fallbacks: 1, withSources: 2, unresolvedRedirects: 1, paramRejected: 1, datedToday: 2, costUsd: 0.03, p50ms: 1200 })
})

test('P01: el informe guarda la línea de tiempo y lo que la misión preguntó', async () => {
  const { timeline, attentionText } = await import('./run.mjs')
  const run = { startedAt: 1000, attention: [], events: [
    { seq: 1, at: 1000, type: 'mission.started' },
    { seq: 2, at: 31_000, type: 'tool.completed', tool: 'web_fetch', summary: 'Consultando: hoteles.example' },
    { seq: 3, at: 95_000, type: 'attention.requested', item: { title: '¿Cuál prefieres?', options: [{ label: 'Hotel Arco Viejo' }, { label: 'Hostal La Lumbre' }] } },
  ] }
  assert.deepEqual(timeline(run).map(e => [e.s, e.type]), [[0, 'mission.started'], [30, 'tool.completed'], [94, 'attention.requested']])
  assert.deepEqual(timeline(run)[2].options, ['Hotel Arco Viejo', 'Hostal La Lumbre'])
  assert.equal(attentionText(run), '¿Cuál prefieres? · Hotel Arco Viejo | Hostal La Lumbre')
})

test('U-R2 (P14): ≥ 300 casos etiquetados; fusiones erróneas ≤ 1 % y preguntas ≤ 15 % sin embeddings', async () => {
  const { calibrationCases, evaluateRouter } = await import('./router-calibration.mjs')
  const cases = calibrationCases()
  assert.ok(cases.length >= 300, String(cases.length))
  for (const group of ['inglés', 'catalán', 'pregunta abierta', 'rutina', '0 candidatas', '50 candidatas', 'cancelada', '13 días', 'sin título', 'mismo tema', 'cortos'])
    assert.ok(cases.some(c => c.group === group), group)
  const { summary } = evaluateRouter(cases)
  assert.ok(summary.wrongMergeRate <= 0.01, JSON.stringify(summary))
  assert.ok(summary.askRate <= 0.15, JSON.stringify(summary))
  // Continuaciones: 70 % sin semántica (inglés, catalán y una sola palabra de sujeto). El 80 % se mide con
  // embeddings reales en dev19 (router-run.mjs). Suelo para no retroceder:
  assert.ok(summary.continuationHits >= 0.68, JSON.stringify(summary))
})

test('U-R4 (P14): 60 objetivos etiquetados; la pista instantánea acierta en español', async () => {
  const { PROFILE_CASES, scoreProfiles, heuristicProfiles } = await import('./profile-cases.mjs')
  assert.equal(PROFILE_CASES.length, 60)
  const { summary } = scoreProfiles(PROFILE_CASES, heuristicProfiles())
  assert.ok(summary.es >= 0.95, JSON.stringify(summary))
})
