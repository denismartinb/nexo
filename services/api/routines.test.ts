import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { createApp } from './app.ts'
import { Automations, MemoryAutomations, type TriggerJob } from './automations.ts'
import { loadConfig } from './config.ts'
import { Engine } from './engine.ts'
import type { Mission } from './mission.ts'
import { MemoryNotifications, Notifications } from './notifications.ts'
import { cronNext, humanSchedule, minute, routineInput } from './routine-schedule.ts'
import { ScriptedModel } from './scripted-model.ts'
import { routineWatchNotice } from './services.ts'
import { MemoryStore } from './store.ts'
import { test } from './test-fixture.ts'
import { asUser, requireUserId } from './user-context.ts'

const monday = routineInput.parse({ title: 'Revisión', instruction: 'Revisa el presupuesto.', trigger: { kind: 'cron', expression: '0 9 * * 1' } })

test('cron calcula el siguiente lunes en Madrid a ambos lados del cambio horario', () => {
  assert.equal(humanSchedule(monday), 'Todos los lunes a las 9:00 (Madrid)')
  assert.equal(cronNext('0 9 * * 1', monday.timezone, Date.UTC(2027, 2, 21)), Date.UTC(2027, 2, 22, 8))
  assert.equal(cronNext('0 9 * * 1', monday.timezone, Date.UTC(2027, 2, 22, 8)), Date.UTC(2027, 2, 29, 7))
  assert.equal(routineInput.safeParse({ ...monday, timezone: 'Nowhere/Unknown' }).success, false)
  assert.equal(routineInput.safeParse({ ...monday, trigger: { kind: 'cron', expression: '0 28 * * *' } }).success, false)
})

function fixture() {
  const store = new MemoryAutomations()
  const jobs: TriggerJob[] = []
  const model = new ScriptedModel()
  const messages: { uid: string; context?: string }[] = []
  const missions = new Map<string, Mission>()
  let now = Date.UTC(2026, 11, 6, 12)
  let price = 125
  const automations = new Automations(store, { async create(id, input) {
    messages.push({ uid: requireUserId(), context: input.routineContext })
    const mission = { id, state: 'queued' } as Mission
    missions.set(id, mission)
    return mission
  } }, {
    async enqueue(job) { jobs.push(job) },
    async publish(job) { jobs.push(job) },
  }, { async send() { return 'dry-run' } }, undefined, () => now, {
    signingMaster: 'test-only-master',
    // Como el real (services.ts): lee con la sesión del dueño. En callbacks no hay sesión: `processRoutine` debe poner `asUser`.
    readMission: async id => { requireUserId(); return missions.get(id) },
    fetchWatch: async () => `Precio: ${price} €`,
    async watch(rule, previous, current) {
      const notice = JSON.parse(await model.prompt('Decide si un cambio', { instruction: rule.instruction, previous, current }, true)).notice
      return notice ? { notice, metric: { value: '89 €', badge: '€', changePercent: -28.8 },
        ...(rule.display === 'threshold' ? { display: { display: 'threshold' as const, data: thresholdData } } : {}) } : undefined
    },
  })
  return { automations, store, jobs, messages, missions, advance: (ms = minute) => { now += ms }, price: (value: number) => { price = value }, now: () => now }
}

test('programa nextRunAt de inmediato, evita duplicados y solapes y recupera tareas', async () => {
  const f = fixture()
  const rule = await f.automations.saveRoutine({ ...monday, trigger: { kind: 'interval', everyMinutes: 1 } })
  assert.equal(f.jobs[0].key, f.now() + minute)
  await f.automations.process(f.jobs[0])
  assert.equal(f.messages.length, 0)
  f.advance()
  await Promise.all([f.automations.process(f.jobs[0]), f.automations.process(f.jobs[0])])
  assert.equal(f.messages.length, 1)
  assert.equal(f.jobs[1].key, f.now() + minute)
  f.advance()
  await f.automations.process(f.jobs[1])
  assert.equal((await f.store.history())[0].reason, 'overlap')
  assert.equal(f.messages.length, 1)
  for (const m of f.missions.values()) m.state = 'completed'
  f.advance()
  await f.automations.sweep()
  assert.equal(f.jobs.at(-1)?.key, f.now())
  await f.automations.process(f.jobs.at(-1)!)
  assert.equal(f.messages.length, 2)
  await f.automations.enable(rule.id, false)
  f.advance()
  await f.automations.process(f.jobs.at(-1)!)
  assert.equal(f.messages.length, 2)
})

const thresholdData = { value: '89 €', current: 89, threshold: 100, rule: 'Por debajo de 100 €' }

test('watch detecta el descenso con datos anterior y actual y avisa una sola vez', async () => {
  const f = fixture()
  const { id } = await f.automations.saveRoutine(routineInput.parse({ title: 'Precio', instruction: 'Avísame si baja de 100 €.', display: 'threshold',
    trigger: { kind: 'watch', everyMinutes: 1, url: 'https://example.com/precio' } }))
  f.advance()
  await f.automations.process(f.jobs.at(-1)!)
  assert.equal((await f.store.history())[0].notice, undefined)
  f.price(89)
  f.advance()
  await f.automations.process(f.jobs.at(-1)!)
  assert.equal((await f.store.history())[0].notice, 'El precio bajó a 89 €.')
  assert.equal((await f.store.history())[0].newResult, true)
  assert.deepEqual((await f.store.history())[0].metric, { value: '89 €', badge: '€', changePercent: -28.8 })
  assert.equal((await f.automations.read(id))?.lastNotice, 'El precio bajó a 89 €.')
  assert.deepEqual((await f.automations.read(id))?.lastDisplay, { display: 'threshold', data: thresholdData })
  f.advance()
  await f.automations.process(f.jobs.at(-1)!)
  assert.equal((await f.store.history()).filter(run => run.ruleId === id && run.notice).length, 1)
  f.price(90)
  f.advance()
  await f.automations.process(f.jobs.at(-1)!)
  assert.equal((await f.store.history()).filter(run => run.ruleId === id && run.newResult).length, 1)
})

test('la vigilancia calcula la variación y conserva avisos sin delta', async () => {
  const read = (metric: unknown) => routineWatchNotice({ prompt: async () => JSON.stringify({ notice: 'El precio bajó.', metric }) },
    'Vigila el precio', '125 €', '89 €')
  const result = await read({ before: 125, after: 89, value: '89 €', badge: '€' })
  assert.equal(result?.metric?.badge, '€')
  assert.ok(Math.abs((result?.metric?.changePercent ?? 0) + 28.8) < 0.00001)
  assert.deepEqual(await read({ before: 0, after: 89, value: '89 €', badge: '€' }), { notice: 'El precio bajó.' })
})

test('la vigilancia conserva el aviso de texto cuando los datos no encajan en la variante solicitada', async () => {
  const read = (cardData: unknown) => routineWatchNotice({ prompt: async () => JSON.stringify({ notice: 'El precio bajó.', cardData }) },
    'Vigila el precio', '125 €', '89 €', 'threshold')
  assert.deepEqual(await read(thresholdData), { notice: 'El precio bajó.', display: { display: 'threshold', data: thresholdData } })
  assert.deepEqual(await read({ ...thresholdData, current: '89' }), { notice: 'El precio bajó.' })
})

test('una vigilancia notifica al titular mediante la bandeja de misiones', async () => {
  const missions = new MemoryStore(), model = new ScriptedModel()
  const engine = new Engine(missions, model)
  const sent: { to: string; body: string }[] = []
  const mail = { async send(message: { to: string; body: string }) { sent.push(message); return 'sent' as const } }
  const notifications = new Notifications(new MemoryNotifications(), missions, mail, 'https://nexo.example.org')
  let price = 125
  const automations = new Automations(new MemoryAutomations(), { async create(key, input) {
    const mission = await engine.create(key, input)
    await notifications.capture(mission)
    return mission
  } }, { async enqueue(job) { if (job.manual) await automations.process(job) }, async publish() {} }, mail,
  undefined, Date.now, { readMission: id => missions.read(id), fetchWatch: async () => `Precio: ${price} €`,
    watch: async (_rule, _previous, current) => ({ notice: current }) })
  await asUser({ uid: 'owner', email: 'owner@example.org' }, async () => {
    const rule = await automations.saveRoutine(routineInput.parse({ title: 'Precio', instruction: 'Avisa de cambios de precio.',
      trigger: { kind: 'watch', url: 'https://example.com/precio' } }))
    await automations.runNow(rule.id)
    assert.equal(sent.length, 0)
    price = 89
    await automations.runNow(rule.id)
    const run = (await automations.history()).find(item => item.state === 'fired')
    assert.ok(run?.missionId)
    assert.equal((await missions.read(run.missionId))?.result, 'Precio: 89 €')
    assert.equal(sent.length, 1)
    assert.equal(sent[0].to, 'owner@example.org')
    assert.equal(sent[0].body, 'Precio: 89 €\n\nhttps://nexo.example.org/chat?m=' + run.missionId)
    await automations.runNow(rule.id)
    assert.equal(sent.length, 1)
  })
})

test('webhook firmado y eventos de conector solo disparan una vez con su contexto', async () => {
  const f = fixture()
  const hook = await f.automations.saveRoutine({ ...monday, trigger: { kind: 'webhook' } })
  assert.equal(hook.signingKey, undefined)
  const body = Buffer.from('{"precio":89}')
  const timestamp = String(f.now() / 1000), eventId = 'evt1'
  const signature = 'sha256=' + createHmac('sha256', f.automations.webhookKey(hook)!).update(timestamp + '.' + eventId + '.').update(body).digest('hex')
  await f.automations.webhook(hook.id, timestamp, eventId, body, signature)
  await f.automations.process(f.jobs[0])
  await f.automations.process(f.jobs[0])
  const event = await f.automations.saveRoutine({ ...monday, trigger: { kind: 'event', source: 'gmail', filter: 'is:unread' } })
  const input = { userId: requireUserId(), ruleId: event.id, source: 'gmail' as const, eventId, data: { messageId: 'message1' } }
  assert.equal(await f.automations.connectorEvent({ ...input, userId: 'another-user' }), false)
  assert.equal(await f.automations.connectorEvent({ ...input, source: 'calendar' }), false)
  assert.equal(await f.automations.connectorEvent(input), true)
  await f.automations.process(f.jobs[1])
  assert.deepEqual(f.messages, [{ uid: input.userId, context: '{"precio":89}' }, { uid: input.userId, context: '{"messageId":"message1"}' }])
})

test('los límites de rutinas activas y ejecuciones se aplican por usuario', async () => {
  const f = fixture()
  const rules = await Promise.all(Array.from({ length: 20 }, () => f.automations.saveRoutine({ ...monday, trigger: { kind: 'event', source: 'gmail' } })))
  await assert.rejects(f.automations.saveRoutine(monday), /20 rutinas/)
  await f.automations.enable(rules[19].id, false)
  await f.automations.saveRoutine(monday)
  await assert.rejects(f.automations.enable(rules[19].id, true), /20 rutinas/)
  for (let i = 0; i < 201; i++) {
    f.advance(1)
    await f.automations.process({ ruleId: rules[0].id, revision: 1, key: 'evt' + i, context: '{}' })
    for (const m of f.missions.values()) m.state = 'completed'
  }
  assert.equal(f.messages.length, 200)
  assert.equal((await f.store.history())[0].reason, 'daily-limit')
  await asUser({ uid: 'other', email: '' }, () => f.automations.saveRoutine(monday))
  f.advance(86_400_000)
  await f.automations.process({ ruleId: rules[0].id, revision: 1, key: 'tomorrow', context: '{}' })
  assert.equal(f.messages.length, 201)
})

test('E2E HTTP scripted: crea una rutina desde texto solo tras aprobar la propuesta', async () => {
  const config = loadConfig({ NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_AUTH_MODE: 'local' })
  const server = createApp(config).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const post = (path: string, body: unknown) => fetch(url + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const json = async (path: string) => (await fetch(url + path)).json()
  const until = async (predicate: () => Promise<boolean>) => {
    const end = Date.now() + 12_000
    while (Date.now() < end) { if (await predicate()) return; await delay(100) }
    assert.fail('Se agotó el tiempo de espera.')
  }
  try {
    const before = (await json('/v1/routines')).length
    assert.equal((await post('/v1/me/memory', { text: 'siempre en inglés' })).status, 201)
    const response = await post('/v1/routines', { text: 'Recuérdame cada lunes a las 9 revisar el presupuesto.' })
    assert.equal(response.status, 202)
    const location = response.headers.get('Location')!
    await until(async () => (await json(location)).state === 'waiting')
    const mission = await json(location)
    assert.match(mission.plan[0].nodes[0].instruction, /Todos los lunes a las 9:00 \(Madrid\)/)
    assert.equal((await json('/v1/routines')).length, before)
    const decision = mission.decisions[0]
    assert.equal((await post('/v1/decisions/' + decision.id + '/resolve', { choice: 'approve', version: decision.version })).status, 200)
    await until(async () => (await json('/v1/routines')).length === before + 1)
    const rule = (await json('/v1/routines')).find((r: { title: string }) => r.title === 'Recordatorio semanal')
    assert.equal(rule.humanSchedule, 'Todos los lunes a las 9:00 (Madrid)')
    assert.ok(rule.nextRunAt > Date.now())
    assert.equal((await post('/v1/routines/' + rule.id + '/run', {})).status, 202)
    const run = (await json('/v1/routines/' + rule.id + '/runs'))[0]
    assert.ok(run.missionId)
    await until(async () => (await json('/v1/missions/' + run.missionId)).state === 'completed')
    assert.equal((await json('/v1/missions/' + run.missionId)).result, 'Here is the result of your request.')
    assert.equal((await json('/v1/missions/' + run.missionId)).routineId, rule.id)
    const agenda = await json('/v1/agenda')
    const reminder = agenda.reminders.find((item: { ruleId: string }) => item.ruleId === rule.id)
    assert.equal(reminder.missionId, run.missionId)
    assert.equal(reminder.preview, 'Here is the result of your request.')
    assert.equal(agenda.remindersUpdating, false)

    const chatMission = await fetch(url + '/v1/missions', { method: 'POST', headers: {
      'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID(),
    }, body: JSON.stringify({ goal: 'Recuérdame cada lunes a las 10 revisar el calendario.' }) })
    assert.equal(chatMission.status, 202)
    const { id } = await chatMission.json()
    await until(async () => (await json('/v1/missions/' + id)).state === 'waiting')
    const { decisions: [pending] } = await json('/v1/missions/' + id)
    assert.equal((await post('/v1/decisions/' + pending.id + '/resolve', { choice: 'reject', version: pending.version })).status, 200)
    assert.equal((await json('/v1/routines')).length, before + 1)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})

test('P18 · I-R3: caída del programador de 2 h ⇒ exactamente una recuperación; la pausa de Nexo dice por qué', async () => {
  const f = fixture()
  const rule = await f.automations.saveRoutine({ ...monday, trigger: { kind: 'cron', expression: '0 * * * *' } })
  const first = f.jobs[0]
  // Dos horas sin programador: pasan dos horas en punto sin ejecutar nada.
  f.advance(2 * 60 * minute + minute)
  await f.automations.sweep()
  await f.automations.sweep()
  for (const job of [first, ...f.jobs.slice(1)]) await f.automations.process(job)
  await Promise.all(f.jobs.map(job => f.automations.process(job)))
  assert.equal(f.messages.length, 1, 'una sola ejecución de recuperación, no una por hora perdida')
  const after = (await f.store.read(rule.id))!
  assert.ok(after.nextAt! > f.now(), 'la siguiente ya es en el futuro')
  const paused = await f.automations.enable(rule.id, false, 'La pausé tras 3 fallos seguidos.')
  assert.equal(paused.pausedReason, 'La pausé tras 3 fallos seguidos.')
  const resumed = await f.automations.enable(rule.id, true)
  assert.equal(resumed.pausedReason, undefined, 'al reactivarla desaparece el motivo')
})
