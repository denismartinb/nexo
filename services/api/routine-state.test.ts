import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { DEV19_AVAILABLE, ALL_MODELS } from '../../packages/contracts/src/router.ts'
import type { Rule } from './automation-types.ts'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import type { RunnerJobs } from './runner-jobs.ts'
import { RunnerService } from './runner-service.ts'
import type { F1Mission } from './runner-store.ts'
import { compare, migrateRule, recordRun, routineChoice, RoutineStates, runContext, SERIES_LIMIT, type RoutineState } from './routine-state.ts'

const env = { NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENGINE: 'runner',
  NPM_REGISTRY: 'https://nexo-agente-npm-proxy.nexo-agente-runner.svc.cluster.local:8443',
  NEXO_RUNNER_STORE_URL: 'https://nexo-agente-api.nexo-agente-runner.svc.cluster.local:8443' }
// Sin el modelo guionizado: el modelo de la misión es el que se elige (no 'scripted').
const { NEXO_MODEL: _scripted, ...real } = env
const realConfig = loadConfig(real)
const DAY = 86_400_000
const M1 = 'Cada mañana a las 8 mide LCP, CLS e INP de https://example.com y envíamelo por email'
const rule = (over: Partial<Rule> = {}) => ({ id: 'r-m1', userId: 'p17', revision: 1, title: 'Rendimiento', instruction: M1, timezone: 'Europe/Madrid',
  trigger: { kind: 'cron', expression: '0 8 * * *' }, action: { kind: 'mission', goal: M1 }, createdAt: 0, active: true, nextAt: null, ...over }) as Rule
const empty = (at = 0): RoutineState => ({ userId: 'p17', routineId: 'r-m1', createdAt: at, updatedAt: at, expireAt: at, revision: 1,
  config: { trigger: 'cron 0 8 * * *', instruction: M1 }, series: [], runs: { count: 0, failuresInRow: 0 } })

test('P17 · U-M1: serie de métricas: primer día sin histórico, media de 7 días, línea base y umbral', () => {
  const t0 = Date.UTC(2026, 11, 1, 7)
  const first = recordRun(empty(t0), 'run-1', { measurements: [{ name: 'LCP', value: 2, unit: 's' }], report: 'LCP 2 s' }, t0, 1)
  assert.deepEqual(first.comparisons, [{ name: 'LCP', value: 2, unit: 's', first: true, rating: 'bueno' }], 'el primer día no compara con nada (pero valora)')
  assert.deepEqual(first.state.baseline, { at: t0, values: { LCP: 2 } })
  let state = first.state
  for (let d = 1; d <= 6; d++) state = recordRun(state, 'run-' + (d + 1), { measurements: [{ name: 'LCP', value: 2 + d / 10 }], report: 'r' }, t0 + d * DAY, 1).state
  // Día 8: la media es la de los 7 días anteriores (2,0 … 2,6 = 2,3), no la de toda la serie.
  const day8 = recordRun(state, 'run-8', { measurements: [{ name: 'LCP', value: 2.76 }], report: 'r' }, t0 + 7 * DAY, 1)
  const lcp = day8.comparisons[0]
  assert.equal(lcp.first, false)
  assert.equal(lcp.mean7, 2.3)
  assert.equal(lcp.deltaPct, 20)
  assert.equal(lcp.baseline, 2)
  assert.equal(lcp.baselinePct, 38)
  assert.equal(lcp.unit, 's', 'la unidad se recuerda entre ejecuciones')
  // Día 15: lo de hace más de 7 días no cuenta.
  const late = compare(day8.state, { name: 'LCP', value: 3 }, t0 + 14 * DAY, 'run-15')
  assert.equal(late.mean7, 2.76)
  // Una métrica nueva entra con su primer valor como línea base, sin tocar las otras.
  const ttfb = recordRun(day8.state, 'run-9', { measurements: [{ name: 'TTFB', value: 300, unit: 'ms' }], report: 'r' }, t0 + 8 * DAY, 1)
  assert.equal(ttfb.comparisons[0].first, true)
  assert.deepEqual(ttfb.state.baseline?.values, { LCP: 2, TTFB: 300 })
})

test('P17: la misma ejecución no duplica su punto, el plan se congela una vez por revisión y la serie tiene tope', () => {
  const at = Date.UTC(2026, 11, 1, 7)
  const a = recordRun(empty(at), 'run-1', { plan: 'Plan A', measurements: [{ name: 'LCP', value: 2 }], report: 'r' }, at, 1)
  assert.equal(a.planFrozen, true)
  const again = recordRun(a.state, 'run-1', { plan: 'Plan B', measurements: [{ name: 'LCP', value: 2.2 }], report: 'r2' }, at + 1000, 1)
  assert.equal(again.planKept, true)
  assert.equal(again.state.plan?.text, 'Plan A', 'el plan congelado no lo cambia una ejecución')
  assert.equal(again.state.series.length, 1, 'repetir la llamada sustituye su punto')
  assert.equal(again.state.series[0].values.LCP, 2.2)
  const edited = recordRun(again.state, 'run-2', { plan: 'Plan nuevo', report: 'r' }, at + DAY, 2)
  assert.equal(edited.planFrozen, true, 'tras editar la instrucción, la ejecución vuelve a planificar')
  assert.equal(edited.state.plan?.revision, 2)
  let state = edited.state
  for (let i = 0; i < SERIES_LIMIT + 5; i++) state = recordRun(state, 'x-' + i, { measurements: [{ name: 'LCP', value: i }], report: 'r' }, at + (i + 2) * DAY, 2).state
  assert.equal(state.series.length, SERIES_LIMIT)
  assert.equal(state.series.at(-1)?.values.LCP, SERIES_LIMIT + 4)
})

test('P17: migración única de una regla de vigilancia con observaciones y último aviso', () => {
  const old = { id: 'r-old', userId: 'p17', revision: 3, title: 'Precio', createdAt: 0, active: true, nextAt: null, lastRunAt: 5_000,
    lastNotice: 'Bajó a 299 €', observations: [{ at: 1_000, value: 329 }, { at: 2_000, value: 'sin dato' }, { at: 3_000, value: 299 }],
    trigger: { kind: 'monitor', everyMinutes: 60, url: 'https://example.com/precio', format: 'json', path: 'price', expected: '299' },
    action: { kind: 'notice', text: 'Avísame si baja de 300 €' } } as Rule
  const state = migrateRule({ ...old, instruction: 'Avísame si baja de 300 €', timezone: 'Europe/Madrid', trigger: { kind: 'watch', everyMinutes: 60, url: 'https://example.com/precio' } } as never, 9_000)
  assert.equal(state.migratedFrom, 'rule')
  assert.deepEqual(state.series.map(p => p.values.valor), [329, 299], 'solo los valores numéricos pasan a la serie')
  assert.deepEqual(state.baseline?.values, { valor: 329 })
  assert.equal(state.lastReport?.text, 'Bajó a 299 €')
  assert.equal(state.config.url, 'https://example.com/precio')
  assert.equal(state.revision, 3)
  assert.ok(state.expireAt > 9_000, 'todo dato nuevo caduca')
})

test('P17: modelo por pickModel: la primera ejecución planifica con el ejecutor fuerte y las siguientes van al papel monitor con 0,50 $', () => {
  const firstDev19 = routineChoice(M1, true, DEV19_AVAILABLE)!
  assert.equal(firstDev19.first, true)
  assert.equal(firstDev19.budgetCents, 150)
  assert.equal(firstDev19.model, 'claude-opus-5-5')
  const runDev19 = routineChoice(M1, false, DEV19_AVAILABLE)!
  assert.equal(runDev19.model, 'claude-haiku-5-5', 'en dev19 (sin Sonnet) la ejecución sigue el plan con Haiku')
  assert.equal(runDev19.budgetCents, 50)
  assert.equal(runDev19.effort, 'high')
  const runAll = routineChoice(M1, false, ALL_MODELS)!
  assert.equal(runAll.model, 'claude-sonnet-5-5')
  assert.equal(routineChoice(M1, false, ['gemini-4-carbon']), undefined, 'sin Claude no se cambia el modelo de siempre')
  // Tanda 1c: «Noticias de tecnología» planificaba con Haiku; el plan congelado se trata como de varios pasos.
  const news = routineChoice('Cada mañana a las 8 envíame las 3 noticias tech más importantes', true, DEV19_AVAILABLE)!
  assert.equal(news.model, 'claude-opus-5-5')
  assert.equal(routineChoice('Cada mañana a las 8 envíame las 3 noticias tech más importantes', false, DEV19_AVAILABLE)!.model, 'claude-haiku-5-5')
})

function quietJobs(): RunnerJobs { return { async enqueue() {}, async create() {}, async delete() { return true } } }

test('P17 · I-R1 e I-R4 (local): plan en la primera ejecución, la segunda lo reutiliza; sin presupuesto termina y se cierra una vez', async () => {
  let now = Date.UTC(2026, 11, 7, 7)
  const closed: F1Mission[] = []
  let states!: RoutineStates
  const runner = new RunnerService(realConfig, quietJobs(), () => now, { async routineFinished(m) {
    closed.push(m)
    await states.close(m.userId, m.routineState!.id, { id: m.id, outcome: m.routineState!.closed ?? 'failed', costCents: m.usage.costCents, model: m.model, ...(m.result ? { summary: m.result } : {}) })
  } })
  states = new RoutineStates(runner.store, () => now)
  const uid = 'p17'
  const r1 = rule()
  // 1.ª ejecución: sin plan ⇒ planifica.
  let state = await states.ensure(r1)
  assert.equal(state.plan, undefined)
  assert.match(runContext(state, 1), /aún no tiene plan/)
  const choice1 = routineChoice(M1, true, DEV19_AVAILABLE)!
  const run1 = await runner.create(uid, 'automation:run-1', { goal: M1, quality: 'equilibrada', attachments: [] }, 'routine', {
    routineState: { id: r1.id, revision: 1, mode: 'on', first: true, effort: choice1.effort }, model: choice1.model, budgetCents: choice1.budgetCents })
  assert.equal(run1.usage.budgetCents, 150)
  await runner.start({ userId: uid, missionId: run1.id, seq: 1 })
  const token1 = (await runner.read(uid, run1.id))!.jobToken!
  const snapshot = await runner.runnerSnapshot({ userId: uid, missionId: run1.id, seq: 1 }, token1)
  assert.deepEqual(snapshot.routine, { id: r1.id, revision: 1, first: true, effort: choice1.effort })
  assert.equal((snapshot.mission as Record<string, unknown>).routineState, undefined, 'el Runner no ve el estado interno')
  const recorded = await states.record(uid, r1.id, run1.id, 1, { plan: '1. PageSpeed de https://example.com\n2. Email con LCP, CLS e INP', measurements: [{ name: 'LCP', value: 2.1, unit: 's' }], report: 'LCP 2,1 s' })
  assert.equal(recorded?.planFrozen, true)
  await runner.checkpoint({ userId: uid, missionId: run1.id, seq: 1 }, token1, { checkpointId: 'done-1', events: [{ type: 'mission.completed', summary: 'LCP 2,1 s', artifactIds: [] }] })
  await runner.markSeen(uid, run1.id, 0).catch(() => undefined) // otro cambio después del cierre no vuelve a cerrar
  assert.equal(closed.length, 1)
  assert.equal(closed[0].routineState?.closed, 'completed')
  state = (await states.read(uid, r1.id))!
  assert.equal(state.runs.count, 1)
  assert.equal(state.lastReport?.text, 'LCP 2,1 s')

  // 2.ª ejecución, al día siguiente: reutiliza el plan (no planifica), Haiku y 0,50 $.
  now += DAY
  state = await states.ensure(r1)
  const first2 = !state.plan || state.plan.revision !== r1.revision
  assert.equal(first2, false)
  const context = runContext(state, 1)
  assert.match(context, /<plan_de_rutina>\n1\. PageSpeed/)
  assert.match(context, /no vuelvas a planificar/)
  const choice2 = routineChoice(M1, first2, DEV19_AVAILABLE)!
  const run2 = await runner.create(uid, 'automation:run-2', { goal: M1, quality: 'equilibrada', attachments: [] }, 'routine', {
    routineState: { id: r1.id, revision: 1, mode: 'on', first: false, effort: choice2.effort }, model: choice2.model, budgetCents: choice2.budgetCents })
  assert.equal(run2.model, 'claude-haiku-5-5')
  assert.equal(run2.usage.budgetCents, 50)
  const second = await states.record(uid, r1.id, run2.id, 1, { plan: 'Otro plan', measurements: [{ name: 'LCP', value: 2.52 }], report: 'LCP 2,52 s' })
  assert.equal(second?.planKept, true)
  assert.equal(second?.comparisons[0].deltaPct, 20)

  // 3.ª ejecución: el presupuesto se agota a mitad ⇒ falla sin pedir nada a nadie y se cierra como «budget».
  now += DAY
  const run3 = await runner.create(uid, 'automation:run-3', { goal: M1, quality: 'equilibrada', attachments: [] }, 'routine', {
    routineState: { id: r1.id, revision: 1, mode: 'on', first: false }, model: 'claude-haiku-5-5', budgetCents: 1 })
  await runner.start({ userId: uid, missionId: run3.id, seq: 1 })
  const token3 = (await runner.read(uid, run3.id))!.jobToken!
  const turn = await runner.recordTurn({ userId: uid, missionId: run3.id, seq: 1 }, token3, 'turn-1', { inputTokens: 100_000, outputTokens: 50_000, cachedTokens: 0 })
  assert.equal(turn.continue, false)
  const failed = (await runner.read(uid, run3.id))!
  assert.equal(failed.state, 'failed')
  assert.equal(failed.attentionCount, 0, 'una rutina no se queda esperando «Ampliar presupuesto»')
  assert.equal(closed.length, 2, 'la 2.ª sigue en marcha: solo se cierran la 1.ª y la 3.ª')
  assert.equal(closed[1].routineState?.closed, 'budget')
  state = (await states.read(uid, r1.id))!
  assert.equal(state.runs.failuresInRow, 1)
  assert.equal(state.lastReport?.outcome, 'budget')
  assert.match(state.lastReport!.text, /presupuesto/)

  // Una misión normal con el mismo tope sí pide ampliar presupuesto (sin cambios fuera de las rutinas con estado).
  const normal = await runner.create(uid, 'normal-1', { goal: 'Busca hoteles', quality: 'rapida', attachments: [] })
  await runner.start({ userId: uid, missionId: normal.id, seq: 1 })
  const tokenN = (await runner.read(uid, normal.id))!.jobToken!
  await runner.recordTurn({ userId: uid, missionId: normal.id, seq: 1 }, tokenN, 'turn-n', { inputTokens: 9_000_000, outputTokens: 1_000_000, cachedTokens: 0 })
  const waiting = (await runner.read(uid, normal.id))!
  assert.notEqual(waiting.state, 'failed')

  // Editar la instrucción (revisión 2) ⇒ la siguiente ejecución vuelve a planificar.
  state = await states.ensure(rule({ revision: 2 }))
  assert.equal(state.revision, 2)
  assert.match(runContext(state, 2), /La instrucción de la rutina cambió/)
  // Borrar la rutina borra su estado.
  await states.remove(uid, r1.id)
  assert.equal(await states.read(uid, r1.id), undefined)
})

async function withApp(extra: Record<string, string>, work: (base: string) => Promise<void>) {
  const server = createApp(loadConfig({ ...env, ...extra })).listen(0, '127.0.0.1')
  await once(server, 'listening')
  try { await work('http://127.0.0.1:' + (server.address() as { port: number }).port) }
  finally { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
}
const send = (base: string, path: string, body: unknown, method = 'POST') => fetch(base + path, { method,
  headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify(body) })
const until = async (predicate: () => Promise<boolean>) => {
  const end = Date.now() + 12_000
  while (Date.now() < end) { if (await predicate()) return; await delay(100) }
  assert.fail('Se agotó el tiempo de espera.')
}

test('P17 · HTTP: con routine.state las ejecuciones no aparecen como misiones, el estado se exporta y se borra con la rutina', async () => {
  const quiet = console.log
  const logged: string[] = []
  console.log = (line: unknown, ...rest: unknown[]) => { if (typeof line === 'string' && line.startsWith('{"event":"routine.')) logged.push(line); else quiet(line, ...rest) }
  try {
    for (const mode of ['off', 'shadow', 'on'] as const) await withApp(mode === 'off' ? {} : { NEXO_FLAGS: 'routine.state=' + mode }, async base => {
      const created = await send(base, '/v1/routines', { title: 'Informe ' + mode, instruction: 'Resume las noticias de hoy', trigger: { kind: 'cron', expression: '0 8 * * *' } })
      assert.equal(created.status, 201)
      const routine = await created.json() as { id: string }
      assert.equal((await send(base, '/v1/routines/' + routine.id + '/run', {})).status, 202)
      let missionId = ''
      await until(async () => {
        const run = (await (await fetch(base + '/v1/routines/' + routine.id + '/runs')).json())[0]
        missionId = run?.missionId ?? ''
        return !!missionId && (await (await fetch(base + '/v1/missions/' + missionId)).json()).state === 'completed'
      })
      const list = (await (await fetch(base + '/v1/missions')).json()).missions as { id: string }[]
      assert.equal(list.some(m => m.id === missionId), mode !== 'on', mode + ': ¿la ejecución está en la lista de misiones?')
      const detail = await (await fetch(base + '/v1/missions/' + missionId)).json()
      assert.equal(detail.id, missionId, 'la ejecución se sigue abriendo desde la historia de la rutina')
      assert.equal(detail.routineState, undefined)
      const state = (await (await fetch(base + '/v1/routines/' + routine.id + '/state')).json()).state
      if (mode === 'off') { assert.equal(state, null); return }
      await until(async () => (await (await fetch(base + '/v1/routines/' + routine.id + '/state')).json()).state?.runs.count === 1)
      const after = (await (await fetch(base + '/v1/routines/' + routine.id + '/state')).json()).state
      assert.equal(after.userId, 'local-owner')
      assert.equal(after.lastReport.outcome, 'completed')
      assert.equal(after.closed, undefined)
      assert.equal((await fetch(base + '/v1/routines/' + routine.id, { method: 'DELETE' })).status, 204)
      assert.equal((await fetch(base + '/v1/routines/' + routine.id + '/state')).status, 404)
    })
  } finally { console.log = quiet }
  const events = logged.map(line => JSON.parse(line))
  assert.ok(events.some(e => e.event === 'routine.choice' && e.mode === 'shadow'), 'en sombra se registra la elección')
  assert.ok(events.some(e => e.event === 'routine.run' && e.mode === 'on' && e.outcome === 'completed'))
  assert.ok(!events.some(e => e.mode === 'off'))
})

test('P19 · el estado de rutina avisa solo fuera del ruido', () => {
  const t0 = Date.UTC(2026, 11, 1, 7)
  let state = empty(t0)
  const lcps = [2300, 2350, 2280, 2320, 2360, 2310]
  lcps.forEach((v, d) => { state = recordRun(state, 'run-' + d, { measurements: [{ name: 'LCP móvil (laboratorio)', value: v, unit: 'ms' }, { name: 'Entradas', value: d }], report: 'r' }, t0 + d * DAY, 1).state })
  const at = t0 + 6 * DAY
  const calm = compare(state, { name: 'LCP móvil (laboratorio)', value: 2420, unit: 'ms' }, at, 'run-6')
  assert.deepEqual([calm.rating, calm.outsideNoise, calm.alert], ['bueno', false, false], 'unos ms más: ruido')
  const worse = compare(state, { name: 'LCP móvil (laboratorio)', value: 3100, unit: 'ms' }, at, 'run-6')
  assert.deepEqual([worse.rating, worse.outsideNoise, worse.alert], ['mejorable', true, true])
  const other = compare(state, { name: 'Entradas', value: 40 }, at, 'run-6')
  assert.equal(other.alert, undefined, 'una cifra que no es de rendimiento no se valora')
  assert.equal(other.rating, undefined)
})
