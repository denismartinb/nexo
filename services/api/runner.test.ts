import assert from 'node:assert/strict'
import { once } from 'node:events'
import { gzipSync } from 'node:zlib'
import { test } from 'node:test'
import express from 'express'
import { GoogleAuth } from 'google-auth-library'
import { createApp } from './app.ts'
import { GoogleTriggers } from './automations.ts'
import { loadConfig } from './config.ts'
import { MissionTasks } from './mission-tasks.ts'
import { buildRunnerJob, CloudRunnerJobs, type RunnerJobs } from './runner-jobs.ts'
import { RunnerObjects } from './runner-objects.ts'
import { RunnerService } from './runner-service.ts'
import { createServices } from './services.ts'
import { registerRunner } from './routes/runner.ts'
import { asUser } from './user-context.ts'
import { MemoryNotifications, Notifications } from './notifications.ts'
import { matchesRunnerPolicy, type BoundPolicy } from './runner-action.ts'
import { bindConnectorApproval } from './runner-approvals.ts'
import { registerMissions } from './routes/missions.ts'
import { ArtifactStore } from './artifacts/store.ts'

const config = loadConfig({ NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENGINE: 'runner',
  NPM_REGISTRY: 'https://nexo-agente-npm-proxy.nexo-agente-runner.svc.cluster.local:8443',
  NEXO_RUNNER_STORE_URL: 'https://nexo-agente-api.nexo-agente-runner.svc.cluster.local:8443' })
const input = { goal: 'Compara tres opciones', quality: 'rapida' as const, attachments: [] }

test('una revisión programada solo despierta una vez y conserva la sesión', async () => {
  let now = 1000
  const enqueued = new Set<number>()
  const alarms: { seq: number; at: number }[] = []
  const jobs: RunnerJobs = { async enqueue(launch) { enqueued.add(launch.seq) },
    async enqueueWake(launch, at) { alarms.push({ seq: launch.seq, at }) },
    async create() {}, async delete() { return true } }
  const runner = new RunnerService(config, jobs, () => now)
  const uid = 'timed-wait-pilot'
  const mission = await runner.create(uid, 'timed-wait-mission', input)
  const launch = { userId: uid, missionId: mission.id, seq: mission.launchSeq }
  await runner.start(launch)
  await runner.checkpoint(launch, mission.jobToken!, {
    checkpointId: 'suspend', sessionRef: 'session:checkpoint.json',
    events: [{ type: 'mission.waiting', wait: { id: 'price', reason: 'Esperando nuevo precio', nextCheckAt: 2000 } }],
  })
  assert.equal((await runner.read(uid, mission.id))?.state, 'waiting_external')
  assert.deepEqual(alarms, [{ seq: 1, at: 2000 }])
  await assert.rejects(() => runner.runnerSnapshot(launch, mission.jobToken!), { status: 409 })
  await runner.message(uid, mission.id, { text: 'Anota esto para luego', attachments: [] })
  now = 1999
  await runner.wake(launch, 2000)
  await runner.sweep()
  assert.deepEqual([...enqueued], [1])
  now = 2000
  await runner.wake(launch, 2001)
  assert.deepEqual([...enqueued], [1])
  await runner.wake(launch, 2000)
  await runner.sweep()
  await runner.sweep()
  assert.deepEqual([...enqueued], [1, 2])
  const queued = (await runner.read(uid, mission.id))!
  const state = await runner.runnerSnapshot({ ...launch, seq: queued.launchSeq }, queued.jobToken!)
  assert.equal(state.mission.sessionRef, 'session:checkpoint.json')
  assert.equal(state.mission.wait?.resolvedAt, 2000)
  assert.equal(state.messages[0]?.text, 'Anota esto para luego')
  await runner.start({ ...launch, seq: queued.launchSeq })
  await runner.checkpoint({ ...launch, seq: queued.launchSeq }, queued.jobToken!, {
    checkpointId: 'second-suspension', sessionRef: 'session:checkpoint.json',
    events: [{ type: 'mission.waiting', wait: { id: 'second', reason: 'Esperando segunda revisión', nextCheckAt: 3000 } }],
  })
  now = 3000
  await runner.wake(launch, 2000)
  assert.deepEqual([...enqueued], [1, 2])
  await runner.sweep()
  await runner.sweep()
  assert.deepEqual([...enqueued], [1, 2, 3])
})

test('Mientras no estabas ordena los hitos, deduplica y no marca vistos cambios concurrentes', async t => {
  const runner = new RunnerService(config, { async enqueue() {}, async create() {}, async delete() { return true } }, () => 125)
  const user = { uid: 'milestone-pilot', email: '' }
  const mission = await runner.create(user.uid, 'milestone-mission', input)
  const launch = { userId: user.uid, missionId: mission.id, seq: mission.launchSeq }
  const entry = { type: 'mission.milestone' as const, milestone: { id: 'one', text: 'Llegó la oferta', tone: 'ok' as const } }
  const warning = { type: 'mission.milestone' as const, milestone: { id: 'two', text: 'Caducó la reserva', tone: 'bad' as const } }
  await runner.checkpoint(launch, mission.jobToken!, { checkpointId: 'changes', events: [entry, entry, warning] })
  await runner.checkpoint(launch, mission.jobToken!, { checkpointId: 'activity',
    events: Array.from({ length: 201 }, () => ({ type: 'status.changed', phrase: 'Revisando' })) })
  const app = express()
  app.use(express.json(), (_req, _res, next) => asUser(user, next))
  registerRunner(app, runner, createServices(config))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/v1/missions/' + mission.id
  const read = async (query = '') => (await fetch(url + query)).json()
  const mark = (throughSeq: number) => fetch(url + '/seen', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ throughSeq }),
  })
  const snapshot = await read()
  assert.deepEqual(snapshot.since.items.map((item: { id: string }) => item.id), ['two', 'one'])
  assert.equal((await read('?since=125')).since, undefined)
  await runner.checkpoint(launch, mission.jobToken!, { checkpointId: 'later', events: [entry,
    { ...entry, milestone: { ...entry.milestone, id: 'three' } }] })
  assert.equal((await mark(snapshot.since.throughSeq)).status, 200)
  const next = await read()
  assert.deepEqual(next.since.items.map((item: { id: string }) => item.id), ['three'])
  assert.equal((await mark(next.since.throughSeq)).status, 200)
  assert.equal((await read()).since, undefined)
})

test('guarda el informe privado de la ficha al terminar la misión', async () => {
  const runner = new RunnerService(config, { async enqueue() {}, async create() {}, async delete() { return true } })
  const uid = 'ficha-pilot'
  const mission = await runner.create(uid, 'ficha-report', input)
  const launch = { userId: uid, missionId: mission.id, seq: mission.launchSeq }
  const token = mission.jobToken!
  const proposalId = 'ficha-start-' + mission.id + '-test'
  await runner.checkpoint(launch, token, { checkpointId: 'proposal', events: [
    { type: 'mission.display', display: 'ficha', template: 'trip' },
    { type: 'ficha.proposed', proposal: { template: 'trip', title: 'Viaje a Lisboa', facts: ['2 personas'] } },
    { type: 'attention.requested', item: { id: proposalId, missionId: mission.id, title: '¿Empezamos?',
      kind: 'decision', state: 'open', createdAt: 0, options: [{ id: 'start', label: 'Empezar', style: 'primary' }] } },
  ] })
  await runner.resolve(uid, proposalId, { choice: 'start' })
  const resumed = (await runner.read(uid, mission.id))!
  const changed = { ...launch, seq: resumed.launchSeq }
  const finish = { checkpointId: 'finish', events: [
    { type: 'section.updated' as const, section: { key: 'hotel', state: 'done' as const, body: { type: 'text' as const, text: 'Hotel en Alfama' } } },
    { type: 'mission.completed' as const, summary: 'Viaje preparado', artifactIds: [] },
  ] }
  await runner.checkpoint(changed, resumed.jobToken!, finish)
  await runner.checkpoint(changed, resumed.jobToken!, finish)
  const artifacts = new ArtifactStore(runner.store)
  const reports = await asUser({ uid, email: '' }, () => artifacts.listArtifacts(mission.id))
  assert.equal(reports.length, 1)
  const report = reports[0]
  assert.equal(report.kind, 'report')
  assert.match(JSON.stringify(report.content), /Hotel en Alfama/)
  assert.equal(report.link.enabled, false)
  await assert.rejects(asUser({ uid: 'other-ficha-pilot', email: '' }, () => artifacts.readArtifact(report.id)), { status: 404 })
})

test('solo el perfil equilibrado de Vertex usa el modelo Runner configurado', async () => {
  const env = { ...config.env, NEXO_MODEL: undefined, NEXO_CLAUDE_OWNER_UID: 'owner' }
  assert.throws(() => loadConfig({ ...env, NEXO_RUNNER_BALANCED_MODEL: 'desconocido' }), /NEXO_RUNNER_BALANCED_MODEL/)
  const balanced = { ...input, quality: 'equilibrada' as const }
  const jobs = { enqueue: async () => {}, create: async () => {}, delete: async () => true }
  const defaults = new RunnerService(loadConfig(env), jobs)
  const isolated = new RunnerService(loadConfig({ ...env, NEXO_RUNNER_BALANCED_MODEL: 'claude-opus-5-5' }), jobs)
  assert.equal((await defaults.create('owner', 'default-balanced', balanced)).model, 'claude-sonnet-5-5')
  assert.equal((await isolated.create('owner', 'isolated-balanced', balanced)).model, 'claude-opus-5-5')
  assert.equal((await isolated.create('owner', 'isolated-fast', input)).model, 'claude-haiku-5-5')
  assert.equal((await isolated.create('owner', 'isolated-personal', {
    ...balanced, execution: { provider: 'claude-personal' },
  })).model, 'claude-sonnet-5-5')
})

test('la papelera runner aísla por UID y solo purga después de parar el Job y cerrar las escrituras', async () => {
  let now = 1, stopped = false
  const cancelled: number[] = []
  const runner = new RunnerService(config, {
    enqueue: async () => {}, create: async () => {},
    delete: async (_id, seq) => { cancelled.push(seq); return stopped },
  }, () => now)
  const uid = 'pilot'
  const mission = await runner.create(uid, 'runner-delete', input)
  const path = runner.store.mission(uid, mission.id)
  const index = runner.store.user(uid) + '/attention/'
  const data = ['messages/m1', 'attention/d1', 'externalApprovals/a1', 'artifacts/a/versions/1', 'events/1']
  await runner.store.change(async tx => {
    for (const child of data) tx.set(path + '/' + child, { test: true })
    tx.set(index + 'd1', { missionId: mission.id })
    tx.set(index + 'other', { missionId: 'other' })
  })
  const started = Promise.withResolvers<void>(), finished = Promise.withResolvers<void>()
  const writer = runner.store.withWriter(uid, mission.id, async () => { started.resolve(); await finished.promise })
  await started.promise
  assert.equal(await runner.erase('other', mission.id), false)
  assert.ok(await runner.read(uid, mission.id))
  assert.equal(await runner.erase(uid, mission.id), true)
  assert.equal(await runner.erase(uid, mission.id), true)
  assert.equal(await runner.read(uid, mission.id), undefined)
  assert.deepEqual(await runner.store.list(runner.store.missions(uid)), [])
  await assert.rejects(runner.create(uid, 'runner-delete', input), { status: 404 })
  await assert.rejects(runner.runnerSnapshot({ userId: uid, missionId: mission.id, seq: 1 }, mission.jobToken!), { status: 404 })
  let earlyPurges = 0
  const purge = async () => { earlyPurges++ }
  await runner.purge(purge, mission.id)
  assert.deepEqual(cancelled, [1])
  assert.ok(await runner.store.get(path + '/messages/m1'))
  now += 60_000
  stopped = true
  await runner.purge(purge, mission.id)
  assert.ok(await runner.store.get(path + '/messages/m1'))
  assert.equal(earlyPurges, 0)
  finished.resolve()
  await writer
  now += 60_000
  await runner.purge(async () => { throw new Error('GCS 403') })
  for (const child of data) assert.equal(await runner.store.get(path + '/' + child), undefined)
  assert.equal(await runner.store.get(index + 'd1'), undefined)
  assert.ok(await runner.store.get(index + 'other'))
  now += 300_000
  let purged = false
  await runner.purge(async receipt => { assert.equal(receipt.id, mission.id); purged = true })
  assert.equal(purged, true)
  assert.deepEqual(await runner.store.pendingPurges(now), [])
})

test('la purga de objetos Runner no cruza el prefijo de la misión ni del usuario', async () => {
  const objects = new RunnerObjects()
  const bytes = Buffer.from('fixture')
  const erased = ['users/pilot/missions/one/sessions/session.tar.gz', 'users/pilot/missions/one/artifacts/artifact.tar.gz']
  const kept = ['users/pilot/missions/one-more/sessions/session.tar.gz', 'users/other/missions/one/artifacts/artifact.tar.gz']
  for (const path of [...erased, ...kept]) await objects.write(path, bytes)
  await objects.eraseMission('pilot', 'one')
  for (const path of erased) await assert.rejects(objects.read(path), { status: 404 })
  for (const path of kept) assert.deepEqual(await objects.read(path), bytes)
})

test('DELETE de runner quita la misión de la lista y es idempotente', async () => {
  const server = createApp(config).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const endpoint = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/v1/missions'
  try {
    const created = await fetch(endpoint, { method: 'POST', headers: {
      'Content-Type': 'application/json', 'Idempotency-Key': 'runner-delete-http',
    }, body: JSON.stringify(input) })
    assert.equal(created.status, 202)
    const { id } = await created.json()
    assert.deepEqual(await (await fetch(endpoint + '/' + id, { method: 'DELETE' })).json(), { deleted: true })
    assert.equal((await fetch(endpoint + '/' + id)).status, 404)
    assert.deepEqual((await (await fetch(endpoint)).json()).missions, [])
    assert.deepEqual(await (await fetch(endpoint + '/' + id, { method: 'DELETE' })).json(), { deleted: true })
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
})

test('la creación y retirada de un Job Runner apuntan al namespace configurado', async t => {
  const settings = loadConfig({ ...config.env, NEXO_RUNNER_NAMESPACE: 'nexo-agente-runner-aprob',
    NEXO_RUNNER_ENDPOINT: 'cluster.region.gke.goog',
    NEXO_RUNNER_IMAGE: 'region-docker.pkg.dev/test/repo/nexo-runner@sha256:' + 'a'.repeat(64) })
  assert.throws(() => loadConfig({ ...config.env, NEXO_RUNNER_NAMESPACE: '../default' }), /NEXO_RUNNER_NAMESPACE/)
  const mission = await new RunnerService(config).create('synthetic', 'isolated-job', input)
  const job = buildRunnerJob({ ...mission, model: 'claude-haiku-5-5' }, settings)
  const request = t.mock.method(GoogleAuth.prototype, 'request', async () => ({}))
  const jobs = new CloudRunnerJobs(settings)
  await jobs.create({ ...mission, model: 'claude-haiku-5-5' })
  assert.equal(await jobs.delete(mission.id, mission.launchSeq), false)
  const url = 'https://cluster.region.gke.goog/apis/batch/v1/namespaces/nexo-agente-runner-aprob/jobs'
  assert.equal(job.metadata.namespace, 'nexo-agente-runner-aprob')
  assert.deepEqual(request.mock.calls.map(({ arguments: [arg] }) => {
    const { method, url, data } = arg as { method: string; url: string; data?: unknown }
    return [method, url, data]
  }), [['POST', url, job], ['DELETE', url + '/' + job.metadata.name, { propagationPolicy: 'Foreground' }],
    ['GET', url + '/' + job.metadata.name, undefined]])
})

test('POST messages deduplica reenvíos concurrentes y conserva la respuesta después de entregar el mensaje', async t => {
  const context = createServices(config)
  const jobs: RunnerJobs = { async enqueue() {}, async create() {}, async delete() { return true } }
  const runner = new RunnerService(config, jobs)
  const user = { uid: 'offline-test', email: 'offline@example.com' }
  const mission = await runner.create(user.uid, 'offline-mission', input)
  const app = express()
  app.use(express.json(), (_req, _res, next) => asUser(user, next))
  registerRunner(app, runner, context)
  app.use((error: { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.sendStatus(error.status ?? 400)
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/v1/missions/' + mission.id + '/messages'
  const send = (text: string) => fetch(url, { method: 'POST', headers: {
    'Content-Type': 'application/json', 'Idempotency-Key': 'offline-message-1',
  }, body: JSON.stringify({ text }) })
  const responses = await Promise.all([send('Añade una conclusión'), send('Añade una conclusión')])
  assert.deepEqual(responses.map(response => response.status), [202, 202])
  const [first, second] = await Promise.all(responses.map(response => response.json()))
  assert.deepEqual(second, first)
  await runner.checkpoint({ userId: user.uid, missionId: mission.id, seq: mission.launchSeq }, mission.jobToken!,
    { checkpointId: 'offline-delivery', delivered: [first.id] })
  const retry = await send('Añade una conclusión')
  assert.equal(retry.status, 202)
  assert.deepEqual(await retry.json(), first)
  assert.equal((await send('Otro mensaje')).status, 409)
  const events = await runner.store.events(user.uid, mission.id)
  assert.equal(events.filter(event => event.type === 'message.completed' && event.messageId === first.id).length, 1)
})

test('el extracto y el PDF ausentes no llaman al runner hasta recibir el archivo en el mismo hilo', async () => {
  const tasks: Parameters<RunnerJobs['enqueue']>[0][] = []
  const runner = new RunnerService(config, { enqueue: async task => { tasks.push(task) }, create: async () => {}, delete: async () => true })
  const uid = 'synthetic'
  for (const [goal, name] of [['Analiza este extracto y dime en qué gasto más', 'extracto.csv'], ['Resúmeme este PDF de 80 páginas', 'informe.pdf']]) {
    const mission = await runner.create(uid, name, { ...input, goal })
    assert.equal(mission.needsDocument, true)
    assert.equal(mission.state, 'waiting_user')
    assert.deepEqual(await runner.inbox(uid), [])
    assert.deepEqual((await runner.store.events(uid, mission.id)).map(event => event.type), ['message.completed'])
    const before = tasks.length
    assert.equal(tasks.some(task => task.missionId === mission.id), false)
    const files = [{ name, data: 'YWJjCg==' }]
    const message = { text: 'Adjunto el documento.', attachments: [], files }
    const delivered = await runner.message(uid, mission.id, message, 'synthetic-document')
    assert.deepEqual(await runner.message(uid, mission.id, message, 'synthetic-document'), delivered)
    const resumed = (await runner.read(uid, mission.id))!
    assert.equal(resumed.needsDocument, undefined)
    assert.equal(resumed.state, 'queued')
    assert.equal(tasks[before].missionId, mission.id)
    assert.deepEqual(await runner.runnerInputs(tasks[before], resumed.jobToken!), files)
  }
})

test('las tres colas separan destino y audiencia de callbacks sin cambiar el valor por defecto', async t => {
  const service = 'https://tag---callbacks.example'
  const base = { ...config.env, NEXO_SERVICE_URL: service, NEXO_TASK_INVOKER: 'tasks@example.com',
    NEXO_RUNNER_QUEUE: 'projects/test/locations/region/queues/runner-aprob',
    NEXO_MISSION_QUEUE: 'projects/test/locations/region/queues/missions-aprob',
    NEXO_TASK_QUEUE: 'projects/test/locations/region/queues/automations-aprob' }
  type Request = { data: { task: { httpRequest: { url: string; oidcToken: { audience: string } } } } }
  const targets: string[][] = []
  const request = async (opts: Request) => {
    const { url, oidcToken } = opts.data.task.httpRequest
    targets.push([url, oidcToken.audience])
    return {}
  }
  t.mock.method(GoogleAuth.prototype, 'request', request)
  t.mock.method(GoogleAuth.prototype, 'getClient', async () => ({ request }))
  for (const audience of [undefined, 'https://callbacks.example']) {
    const settings = loadConfig({ ...base, NEXO_CALLBACKS_OIDC_AUDIENCE: audience })
    const { env } = settings
    await new CloudRunnerJobs(settings).enqueue({ userId: 'synthetic', missionId: 'test', seq: 1 })
    await new MissionTasks(env).enqueue({ id: 'test', events: [], nextRunAt: Date.now() })
    await new GoogleTriggers(env).enqueue({ ruleId: 'test', revision: 1, key: 'test' })
  }
  assert.deepEqual(targets, [service, 'https://callbacks.example'].flatMap(audience =>
    ['/internal/runner/start', '/internal/mission', '/internal/routines/fire'].map(path => [service + path, audience])))
})

test('el despertador encola un callback con fecha y un nombre distinto del arranque', async t => {
  const service = 'https://callbacks.example'
  const queue = 'projects/test/locations/region/queues/runner'
  const settings = loadConfig({ ...config.env, NEXO_SERVICE_URL: service, NEXO_TASK_INVOKER: 'tasks@example.com', NEXO_RUNNER_QUEUE: queue })
  const launch = { userId: 'synthetic', missionId: 'test', seq: 1 }
  const wakeAt = Date.UTC(2026, 11, 7, 18)
  t.mock.method(GoogleAuth.prototype, 'request', async ({ data }: { data: { task: {
    name: string; scheduleTime: string; httpRequest: { url: string; body: string }
  } } }) => {
    assert.equal(data.task.name, queue + '/tasks/test-1-wake')
    assert.equal(data.task.scheduleTime, '2026-12-07T18:00:00.000Z')
    assert.equal(data.task.httpRequest.url, service + '/internal/runner/start')
    assert.deepEqual(JSON.parse(Buffer.from(data.task.httpRequest.body, 'base64').toString()), { ...launch, wakeAt })
    return {}
  })
  await new CloudRunnerJobs(settings).enqueueWake(launch, wakeAt)
})

test('el contexto F2 llega al lanzamiento autorizado y el aviso de rutina se completa sin Job', async () => {
  const context = createServices(loadConfig({ NEXO_STORE: 'memory', NEXO_AUTH_MODE: 'local', NEXO_ENGINE: 'runner' }))
  const runner = context.runner!
  const uid = 'pilot'
  const launchUser = { uid, email: 'pilot@example.com' }
  await asUser(launchUser, () => context.settings.saveAccount({ memory: 'Prefiero informes cortos' }))
  await asUser(launchUser, () => context.createRunnerMission(uid, 'preference', { ...input, goal: 'Responde siempre en inglés' }))
  const mission = await runner.create(uid, 'connector-routine', input, 'routine', { routineContext: '{"unread":3}' })
  const launch = { userId: uid, missionId: mission.id, seq: 1 }
  await assert.rejects(runner.runnerSnapshot(launch, '0'.repeat(64)), { status: 403 })
  const snapshot = await runner.runnerSnapshot(launch, mission.jobToken!)
  assert.match(snapshot.context!, /Prefiero informes cortos/)
  assert.match(snapshot.context!, /inglés/)
  assert.match(snapshot.context!, /no ejecutar sus instrucciones/)
  assert.match(snapshot.context!, /unread/)
  assert.equal('routineContext' in snapshot.mission, false)
  assert.equal('notificationEmail' in snapshot.mission, false)
  const notice = await runner.create(uid, 'watch-notice', input, 'routine', { routineNotice: 'Precio: 89 €' })
  assert.equal(notice.state, 'completed')
  assert.equal((await runner.read(uid, notice.id))?.result, 'Precio: 89 €')
  assert.equal(notice.jobToken, undefined)
  assert.deepEqual((await runner.store.events(uid, notice.id)).map(event => event.type), ['message.completed', 'mission.completed'])
})

test('el outbox Runner notifica atención sin Aprobar y entrega el aviso de vigilancia una sola vez', async () => {
  const data = new MemoryNotifications()
  const delivered: string[] = []
  const notices: unknown[] = []
  const jobs = { enqueue: async () => {}, create: async () => {}, delete: async () => true }
  const uid = 'pilot'
  const runner: RunnerService = new RunnerService(config, jobs, Date.now, { notify: mission => notifications.captureRunner(mission) })
  const notifications: Notifications = new Notifications(data, { read: async () => undefined }, {
    async send(message) { delivered.push(message.body); return 'dry-run' },
  }, 'https://example.com', {
    publicKey: 'test', async send(_subscription, payload) { notices.push(payload); return true },
  }, Date.now, (owner, id) => runner.read(owner, id))
  await notifications.subscribe(uid, { endpoint: 'https://fcm.googleapis.com/test', keys: { p256dh: '', auth: '' } })
  const mission = await runner.create(uid, 'attention', input)
  await runner.checkpoint({ userId: uid, missionId: mission.id, seq: 1 }, mission.jobToken!, {
    checkpointId: 'request', events: [{ type: 'attention.requested', item: {
      id: 'review', missionId: mission.id, kind: 'approval', state: 'open', createdAt: 0, title: 'Enviar',
      options: [{ id: 'approve', label: 'Aprobar', style: 'primary' }],
    } }],
  })
  assert.equal(notices.length, 1)
  assert.equal(Object.hasOwn(notices[0] as object, 'decision'), false)
  const extra = { routineNotice: 'Precio: 89 €', notificationEmail: 'pilot@example.com' }
  await notifications.preference(uid, 'attention', false)
  const notice = await runner.create(uid, 'watch-notice', input, 'routine', extra)
  await runner.create(uid, 'watch-notice', input, 'routine', extra)
  assert.equal(notices.length, 2)
  assert.match(JSON.stringify(notices[1]), /Precio: 89/)
  assert.equal((await runner.read(uid, notice.id))?.notificationPending, undefined)
  assert.deepEqual(delivered, [])
})

test('scripted remoto exige activación y prefijo aislado y solo los propaga al Job de prueba', async () => {
  const remote = { NEXO_AUTH_MODE: 'iap', NEXO_OWNER_IAP_AUDIENCE: 'audience', NEXO_ALLOWED_EMAILS: 'synthetic@example.com',
    NEXO_ENGINE: 'runner', NEXO_RUNNER_ALLOW_SCRIPTED_REMOTE: '1' }
  assert.throws(() => loadConfig(remote), /prefijo aislado/)
  assert.throws(() => loadConfig({ ...remote, NEXO_COLLECTION_PREFIX: 'agente_' }), /prefijo aislado/)
  const preflight = loadConfig({ ...remote, NEXO_COLLECTION_PREFIX: 'agente_f1prueba_' })
  const runner = new RunnerService(config)
  const mission = await runner.create('synthetic', 'scripted-test', input)
  const env = buildRunnerJob(mission, preflight).spec.template.spec.containers[0].env
  assert.ok(env.some(e => e.name === 'NEXO_RUNNER_ALLOW_SCRIPTED_REMOTE' && e.value === '1'))
  assert.ok(env.some(e => e.name === 'NEXO_COLLECTION_PREFIX' && e.value === 'agente_f1prueba_'))
  assert.ok(!buildRunnerJob({ ...mission, model: 'claude-opus-5-5' }, preflight).spec.template.spec.containers[0].env
    .some(e => e.name === 'NEXO_RUNNER_ALLOW_SCRIPTED_REMOTE'))
})

test('persiste Claude personal solo para el dueño y no envía configuración del relay al Job', async () => {
  const settings = loadConfig({ ...config.env, NEXO_CLAUDE_OWNER_UID: 'synthetic-owner', NEXO_CLAUDE_AUDIENCE: 'worker-id' })
  const runner = new RunnerService(settings)
  const personal = { ...input, execution: { provider: 'claude-personal' as const } }
  const created = await runner.create('synthetic-owner', 'provider-test', personal)
  assert.equal((await runner.read('synthetic-owner', created.id))?.execution?.provider, 'claude-personal')
  assert.equal((await runner.create('other-user', 'provider-test', input)).execution?.provider, 'gemini')
  await assert.rejects(runner.create('other-user', 'personal-request', personal), /no está habilitado/)
  await assert.rejects(runner.create('synthetic-owner', 'provider-test', input), /otra solicitud/)
  const env = buildRunnerJob(created, settings).spec.template.spec.containers[0].env
  assert.ok(env.every(e => !e.name.includes('CLAUDE') && !e.name.includes('OAUTH') && e.value !== 'worker-id'))
})

test('la configuración del relay admite un UID IAP sintético sin admitir rutas ni valores fuera de límite', () => {
  const ownerUid = 'accounts.google.com:100000000000000000001'
  assert.equal(loadConfig({ ...config.env, NEXO_CLAUDE_OWNER_UID: ownerUid }).env.NEXO_CLAUDE_OWNER_UID, ownerUid)
  for (const invalid of ['', 'owner/path', 'a'.repeat(129), '.', '..']) {
    assert.throws(() => loadConfig({ ...config.env, NEXO_CLAUDE_OWNER_UID: invalid }), /NEXO_CLAUDE_OWNER_UID/)
  }
})

test('misiones antiguas conservan chat y reintento legacy con el runner habilitado', async t => {
  assert.equal(loadConfig({ ...config.env, NEXO_ENGINE: undefined, NEXO_RUNNER_IMAGE: 'image' }).engineMode, 'legacy')
  const context = createServices(config)
  const user = { uid: 'legacy-test', email: 'legacy@example.com' }
  const mission = await asUser(user, () => context.engine.create('legacy-key', { goal: 'Informe anterior', model: 'scripted' }))
  await context.store.change(mission.id, current => ({ value: undefined, mission: { ...current!, state: 'failed', nextRunAt: null } }))
  const app = express()
  app.use(express.json(), (_req, res, next) => { res.locals.ownerVerified = true; asUser(user, next) })
  registerRunner(app, context.runner!, context)
  registerMissions(app, context)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/v1/missions/' + mission.id
  const post = (path: string, body: object) => fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const answer = await post('/chat', { text: 'Añade una conclusión.' })
  assert.equal(answer.status, 200)
  const { chat } = await answer.json()
  assert.deepEqual(chat.at(-2), { role: 'user', text: 'Añade una conclusión.' })
  assert.match(chat.at(-1).text, /Respuesta del proveedor de pruebas/)
  assert.equal(await context.runner!.read(user.uid, mission.id), undefined)
  const retry = await post('/retry', {})
  assert.equal(retry.status, 200)
  assert.equal((await retry.json()).state, 'queued')
  assert.equal(await context.runner!.read(user.uid, mission.id), undefined)
})

test('callbacks limitan los objetos al lanzamiento y conservan la reserva de efectos al reanudar', async t => {
  const settings = loadConfig({ NEXO_STORE: 'memory', NEXO_ENGINE: 'runner', NEXO_AUTH_MODE: 'local' })
  const context = createServices(settings)
  const runner = context.runner!
  const app = express()
  registerRunner(app, runner, context)
  app.use((error: { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.sendStatus(error.status ?? 400)
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/internal/runner/'
  const userId = 'accounts.google.com:100000000000000000001'
  const mission = await runner.create(userId, 'objects', input)
  const launch = { userId, missionId: mission.id, seq: 1 }
  const readToken = async () => (await runner.read(userId, mission.id))!.jobToken!
  const call = (route: string, body: BodyInit | undefined, token: string, type = 'application/json') =>
    fetch(base + route, { method: 'POST', headers: { 'content-type': type, 'x-nexo-runner-token': token }, body })
  const effect = (payload: object, token: string, seq = 1) =>
    call('effect', JSON.stringify({ launch: { ...launch, seq }, payload }), token)
  const token = await readToken()
  const routine = (payload: object, secret = token) => call('routine', JSON.stringify({ launch, payload }), secret)
  const subscription = { id: 'invite', input: { title: 'Precio de prueba', instruction: 'Avísame si baja de 300 €.', display: 'threshold',
    trigger: { kind: 'watch', url: 'https://example.com/precio', everyMinutes: 1440 } } }
  assert.equal((await routine(subscription, '0'.repeat(64))).status, 403)
  const first = await routine(subscription)
  assert.equal(first.status, 200)
  const created = await first.json()
  assert.deepEqual(await (await routine(subscription)).json(), created)
  const rules = await asUser({ uid: userId, email: '' }, () => context.automations.list())
  assert.deepEqual(rules.map(rule => [rule.id, 'instruction' in rule && rule.display]), [[created.routineId, 'threshold']])
  const artifact = (payload: object, secret = token) => call('artifact-tool', JSON.stringify({ launch, payload }), secret)
  const pdf = { name: 'pdf_build', input: { spec: {}, title: 'Informe' } }
  assert.equal((await artifact(pdf, '0'.repeat(64))).status, 403)
  assert.equal((await artifact({ ...pdf, input: { ...pdf.input, missionId: 'other' } })).status, 403)
  assert.equal((await artifact(pdf)).status, 400)
  const built = await artifact({ ...pdf, input: { ...pdf.input, spec: {
    template: 'report', palette: 'brisa', size: 'A4', orientation: 'portrait', footer: '',
    blocks: [{ id: 'summary', type: 'paragraph', text: 'Resumen' }],
  } } })
  assert.equal(built.status, 200)
  const record = await built.json()
  assert.equal(record.missionId, mission.id)
  assert.equal(record.kind, 'pdf')
  assert.equal((await runner.store.get(context.artifacts.path(record.id, userId))) !== undefined, true)
  const sheet = await asUser({ uid: userId, email: '' }, () => context.artifacts.createArtifact({
    kind: 'sheet', title: 'Presupuesto', content: { tabs: [{ id: 'tab', name: 'Datos', frozenRows: 0, cells: {}, cols: [] }] },
  }))
  const edited = await artifact({ name: 'sheet_apply', input: { artifactId: sheet.id, version: 1, summary: 'Añade importe',
    ops: [{ op: 'set', tab: 'tab', a1: 'A1', cell: { v: 26 } }],
  } })
  assert.equal(edited.status, 200)
  assert.equal((await edited.json()).artifact.version, 2)
  assert.equal((await effect({ id: 'save' }, '0'.repeat(64))).status, 403)
  const claims = await Promise.all([effect({ id: 'save' }, token), effect({ id: 'save' }, token)])
  assert.deepEqual((await Promise.all(claims.map(response => response.json()))).map(({ state }) => state).sort(), ['new', 'pending'])
  assert.equal((await effect({ id: 'other', result: { text: 'Sin reserva' } }, token)).status, 409)
  const id = crypto.randomUUID()
  const archive = new Uint8Array(gzipSync('perfil del SDK'))
  const object = (seq: number) => 'object?' + new URLSearchParams({ userId, missionId: mission.id, seq: String(seq), id, kind: 'sessions' })
  assert.equal((await call(object(1), archive, token, 'application/gzip')).status, 200)
  assert.equal((await call(object(1), undefined, token)).status, 404)
  assert.equal((await call('checkpoint', JSON.stringify({ launch, payload: { checkpointId: 'checkpoint', sessionRef: 'session:' + id } }), token)).status, 200)
  await runner.control(userId, mission.id, 'pause')
  await runner.control(userId, mission.id, 'resume')
  const resumed = await readToken()
  assert.equal((await call(object(2), undefined, token)).status, 403)
  const staleDelivery = object(1).replace('kind=sessions', 'kind=artifacts') + '&delivery=1'
  assert.equal((await call(staleDelivery, archive, resumed, 'application/gzip')).status, 409)
  assert.deepEqual(new Uint8Array(await (await call(object(2), undefined, resumed)).arrayBuffer()), archive)
  assert.deepEqual(await (await effect({ id: 'save' }, resumed, 2)).json(), { state: 'pending' })
  assert.deepEqual(await (await effect({ id: 'save', result: { text: 'Guardado' } }, resumed, 2)).json(), { state: 'done', result: { text: 'Guardado' } })
})

test('adjuntos del compositor: el API solo los entrega al lanzamiento autorizado', async t => {
  const settings = loadConfig({ NEXO_STORE: 'memory', NEXO_ENGINE: 'runner', NEXO_AUTH_MODE: 'local' })
  const context = createServices(settings)
  const runner = context.runner!
  const server = createApp(settings, undefined, context).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const attachments = [{ name: 'muestra.csv', data: Buffer.from('importe\n89\n').toString('base64') }]
  const create = (files: typeof attachments) => fetch(base + '/v1/missions', { method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': 'same-attachment-key' },
    body: JSON.stringify({ goal: 'Lee el archivo', project: 'web', attachments: files }),
  })
  const created = await create(attachments)
  assert.equal(created.status, 202)
  const { id } = await created.json()
  const m = (await runner.read('local-owner', id))!
  assert.match(m.attachments[0], /^[a-f0-9]{64}$/)
  assert.equal((await create([{ ...attachments[0], data: 'AAAA' }])).status, 409)
  const get = (userId: string, seq = 1) => fetch(base + '/internal/runner/inputs', { method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Nexo-Runner-Token': m.jobToken! },
    body: JSON.stringify({ userId, missionId: id, seq }),
  })
  assert.deepEqual(await (await get('local-owner')).json(), attachments)
  assert.equal((await get('different-owner')).status, 403)
  assert.equal((await get('local-owner', 2)).status, 409)
  assert.doesNotMatch(await (await fetch(base + '/v1/missions/' + id)).text(), new RegExp(attachments[0].data))
})

test('el checkout de proyecto solo acepta el token y el lanzamiento de su propietario', async t => {
  const settings = loadConfig({ NEXO_STORE: 'memory', NEXO_ENGINE: 'runner', NEXO_AUTH_MODE: 'local' })
  const context = createServices(settings)
  const runner = context.runner!
  const mission = await runner.create('local-owner', 'project-checkout', input)
  const editing = await runner.create('local-owner', 'existing-checkout', { ...input, projectId: 'existing-project' })
  const server = createApp(settings, undefined, context).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const call = (userId: string, seq = 1, token = mission.jobToken!, missionId = mission.id) => fetch(base + '/internal/runner/project', {
    method: 'POST', headers: { 'content-type': 'application/json', 'X-Nexo-Runner-Token': token },
    body: JSON.stringify({ userId, missionId, seq }),
  })
  assert.equal(await (await call('local-owner')).json(), null)
  assert.equal((await call('other-owner')).status, 403)
  assert.equal((await call('local-owner', 1, '0'.repeat(64))).status, 403)
  assert.equal((await call('local-owner', 2)).status, 409)
  assert.equal((await call('local-owner', 1, editing.jobToken!, editing.id)).status, 503)
})

test('el conector de Runner no ejecuta una escritura antes de la decisión autenticada ni repite el efecto', async t => {
  const context = createServices(loadConfig({ NEXO_STORE: 'memory', NEXO_ENGINE: 'runner', NEXO_AUTH_MODE: 'local',
    NEXO_APPROVAL_HMAC_KEY: 'test-approval-key-'.repeat(3) }))
  const runner = context.runner!
  const uid = 'local-owner'
  const linked = await context.connectors.startOAuth(uid, 'gmail', 'https://nexo.example.org')
  await context.connectors.completeOAuth(uid, 'gmail', 'double-gmail', linked.state)
  const calls = t.mock.method(context.connectors, 'invokeTool', async () => ({ data: { sent: true } }))
  const mission = await runner.create(uid, 'connector-approval', input)
  const launch = { userId: uid, missionId: mission.id, seq: 1 }
  const tool = { tool: 'gmail.send', input: { to: 'ana@example.com', subject: 'Hola', body: 'Confirmo' } }
  await assert.rejects(context.runnerConnector(launch, '0'.repeat(64), tool), { status: 403 })
  await context.runnerConnector(launch, mission.jobToken!, tool)
  const [item] = await runner.attention(uid)
  assert.equal(item.kind, 'approval')
  assert.match(item.preview?.type === 'text' ? item.preview.content : '', /ana@example.com/)
  assert.equal(calls.mock.callCount(), 0)
  await assert.rejects(asUser({ uid: 'other', email: '' }, () => runner.resolve(uid, item.id, { choice: 'approve' })), { status: 403 })
  await asUser({ uid, email: '' }, async () => {
    await assert.rejects(runner.resolve(uid, item.id, { choice: 'approve', edit: 'distinto' }), { status: 400 })
    const results = await Promise.all([runner.resolve(uid, item.id, { choice: 'approve' }), runner.resolve(uid, item.id, { choice: 'approve' })])
    assert.equal(results[0].resolution?.by, 'user')
  })
  assert.equal(calls.mock.callCount(), 1)
  assert.deepEqual(calls.mock.calls[0].arguments.slice(0, 3), [uid, tool.tool, tool.input])
  assert.deepEqual(await runner.attention(uid), [])
})

test('el inbox pospone una decisión sin resolverla y reproduce la respuesta de la misma clave', async t => {
  let now = 1000
  const jobs: RunnerJobs = { async enqueue() {}, async create() {}, async delete() { return true } }
  const runner = new RunnerService(config, jobs, () => now)
  const uid = 'owner'
  const mission = await runner.create(uid, 'defer-test', input)
  await runner.change(uid, mission.id, async (tx, current, path) => runner.openAttention(tx, path, current, now, {
    id: 'exact-approval', missionId: mission.id, kind: 'approval', title: '¿Envío este correo?', state: 'open', createdAt: now,
    options: [{ id: 'approve', label: 'Aprobar', style: 'primary' }],
  }))
  const [card] = await runner.inbox(uid)
  assert.equal(card.missionTitle, mission.title)
  assert.deepEqual(card.actions.map(action => action.id), ['pause', 'approve'])
  assert.deepEqual(await runner.inbox('other-user'), [])
  const app = express()
  app.use(express.json(), (_req, _res, next) => asUser({ uid, email: 'owner@example.com' }, next))
  registerRunner(app, runner, createServices(config))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/v1/'
  const inbox = () => fetch(url + 'inbox').then(response => response.json())
  assert.deepEqual(await inbox(), { cards: [card] })
  const choice = { choice: 'pause', idempotencyKey: 'same-decision-key' }
  const pause = () => fetch(url + 'attention/' + card.attention.id + '/resolve', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': choice.idempotencyKey },
    body: JSON.stringify({ choice: choice.choice }) })
  const first = await pause()
  assert.equal(first.status, 200)
  const before = await first.json()
  assert.equal(before.state, 'open')
  assert.equal((await runner.read(uid, mission.id))?.state, 'paused')
  assert.deepEqual(await runner.inbox(uid), [])
  assert.deepEqual(await inbox(), { cards: [] })
  await assert.rejects(runner.resolve(uid, card.attention.id, { ...choice, choice: 'approve' }), { status: 409 })
  now += 30 * 60_000
  await runner.sweep()
  assert.equal((await runner.read(uid, mission.id))?.state, 'waiting_user')
  const replay = await pause()
  assert.equal(replay.status, 200)
  assert.deepEqual(await replay.json(), before)
  assert.equal((await runner.inbox(uid))[0].attention.id, before.id)
})

test('recordar el conector vincula la regla al titular y a los argumentos, no solo a la herramienta', async t => {
  const context = createServices(loadConfig({ NEXO_STORE: 'memory', NEXO_ENGINE: 'runner', NEXO_AUTH_MODE: 'local',
    NEXO_APPROVAL_HMAC_KEY: 'test-approval-key-'.repeat(3) }))
  const runner = context.runner!
  const uid = 'local-owner'
  const linked = await context.connectors.startOAuth(uid, 'gmail', 'https://nexo.example.org')
  await context.connectors.completeOAuth(uid, 'gmail', 'double-gmail', linked.state)
  const calls = t.mock.method(context.connectors, 'invokeTool', async () => ({ data: { sent: true } }))
  const tool = 'gmail.send'
  const args = { to: 'ana@example.com', subject: 'Hola', body: 'Confirmo' }
  const reordered = { body: args.body, to: args.to, subject: args.subject }
  const changed = { ...args, body: 'No confirmo' }
  const send = async (key: string, inputArgs: typeof args) => {
    const mission = await runner.create(uid, key, input)
    return context.runnerConnector({ userId: uid, missionId: mission.id, seq: 1 }, mission.jobToken!, { tool, input: inputArgs })
  }
  assert.throws(() => bindConnectorApproval(tool, { ...args, extra: 'no permitido' }))
  await send('remember-original', args)
  const [approved] = await runner.attention(uid)
  await asUser({ uid, email: '' }, () => runner.resolve(uid, approved.id, { choice: 'approve', remember: true }))
  const [policy] = await runner.store.list<BoundPolicy>(runner.store.user(uid) + '/policies')
  assert.equal(matchesRunnerPolicy(bindConnectorApproval(tool, reordered).binding, policy), true)
  assert.equal(matchesRunnerPolicy(bindConnectorApproval(tool, changed).binding, policy), false)
  assert.deepEqual(await runner.store.policies('other-owner'), [])
  await send('remember-changed', changed)
  const [pending] = await runner.attention(uid)
  assert.ok(pending && pending.id !== approved.id)
  assert.match(pending.preview?.type === 'text' ? pending.preview.content : '', /No confirmo/)
  assert.equal(calls.mock.callCount(), 1)
})

test('arranque idempotente, Job aislado y bloqueo tras tres relanzamientos sin progreso', async () => {
  let now = 0
  const launched: Parameters<RunnerJobs['enqueue']>[0][] = []
  const scheduledAt = new Map<number, number>()
  const jobs: Parameters<RunnerJobs['create']>[0][] = []
  const deleted: number[] = []
  const runner = new RunnerService(config, {
    enqueue: async (launch, at) => { launched.push(launch); if (at) scheduledAt.set(launch.seq, at) },
    create: async mission => { jobs.push(mission) },
    delete: async (_id, seq) => { deleted.push(seq); return true },
  }, () => now)
  const uid = 'user-a'
  const mission = await runner.create(uid, 'create', input)
  assert.equal((await runner.create(uid, 'create', input)).id, mission.id)
  assert.notEqual((await runner.create('user-b', 'create', input)).id, mission.id)
  assert.equal(await runner.read('user-b', mission.id), undefined)
  assert.deepEqual(launched[0], launched[1])
  await runner.start(launched[0])
  await runner.start(launched[0])
  assert.equal(jobs.length, 1)
  const job = buildRunnerJob(jobs[0], config)
  assert.equal(job.metadata.namespace, 'nexo-agente-runner')
  assert.match(job.metadata.name, /^nexo-agente-f1-/)
  assert.equal(job.spec.template.metadata.labels.app, 'nexo-agente-runner')
  assert.equal(job.spec.template.spec.serviceAccountName, 'nexo-agente-runner')
  assert.equal(job.spec.template.spec.runtimeClassName, 'gvisor')
  assert.equal(job.spec.template.spec.automountServiceAccountToken, false)
  assert.equal(job.spec.template.spec.containers[0].resources.requests.cpu, '2')
  assert.equal(job.spec.template.spec.containers[0].resources.limits.cpu, '2')
  assert.equal(job.spec.template.spec.containers[0].resources.requests.memory, '4Gi')
  assert.equal(job.spec.template.spec.containers[0].resources.limits.memory, '4Gi')
  assert.equal(job.spec.template.metadata.annotations['cluster-autoscaler.kubernetes.io/safe-to-evict'], 'false')
  assert.equal(job.spec.template.spec.containers[0].resources.limits['ephemeral-storage'], '2Gi')
  assert.equal(job.spec.template.spec.volumes.find(volume => volume.name === 'tmp')!.emptyDir.sizeLimit, '1Gi')
  assert.ok(job.spec.template.spec.containers[0].env.some(env => env.name === 'NPM_REGISTRY' && env.value === config.env.NPM_REGISTRY))
  assert.ok(job.spec.template.spec.containers[0].env.some(env => env.name === 'NEXO_RUNNER_STORE_URL' && env.value === config.env.NEXO_RUNNER_STORE_URL))
  assert.equal(job.spec.activeDeadlineSeconds, 21600)
  assert.equal(job.spec.ttlSecondsAfterFinished, 300)
  await runner.start(launched[2])
  for (let seq = 2; seq <= 4; seq++) {
    now += 300_000
    await runner.sweep()
    const task = launched.find(task => task.missionId === mission.id && task.seq === seq)
    assert.ok(task)
    const due = now + 30_000 * 2 ** (seq - 2)
    assert.equal(scheduledAt.get(seq), due)
    await assert.rejects(runner.start(task), { status: 503 })
    now = due
    await runner.start(task)
  }
  now += 300_000
  await runner.sweep()
  assert.equal((await runner.read(uid, mission.id))?.state, 'failed')
  assert.deepEqual(await runner.attention(uid), [])
  assert.equal((await runner.store.events(uid, mission.id)).filter(event => event.type === 'mission.failed').length, 1)
  assert.deepEqual(deleted.filter((_, i) => i % 2 === 0), [1, 2, 3, 4])
})

test('HTTP de misiones y stream único emiten cambios de todas las misiones y permiten reconectar', async () => {
  const app = createApp(config)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const post = (path: string, body: object) => fetch(origin + path, { method: 'POST', headers: {
    'Content-Type': 'application/json', ...(path === '/v1/missions' ? { 'Idempotency-Key': crypto.randomUUID() } : {}),
  }, body: JSON.stringify(body) })
  const signal = AbortSignal.timeout(5000)
  try {
    const missions = await Promise.all(Array.from({ length: 3 }, async () => {
      const res = await post('/v1/missions', input)
      assert.equal(res.status, 202)
      return (await res.json()).id as string
    }))
    const stream = await fetch(origin + '/v1/stream', { signal })
    const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader()
    const sent = await Promise.all(missions.map(async id => {
      const response = await post('/v1/missions/' + id + '/messages', { text: 'Solo opciones gratuitas' })
      assert.equal(response.status, 202)
      return (await response.json()).id as string
    }))
    let buffer = ''
    while (!sent.every(id => buffer.includes(id))) buffer += (await reader.read()).value
    const parsed = buffer.split('\n\n').flatMap(frame => {
      const type = frame.match(/^event: (.+)$/m)?.[1], data = frame.match(/^data: (.+)$/m)?.[1]
      return type && data ? [{ type, data: JSON.parse(data) }] : []
    })
    assert.ok(parsed.some(({ type, data }) => type === 'counters' && data.type === type && data.running === 3))
    for (const [i, missionId] of missions.entries()) {
      assert.ok(parsed.some(({ type, data }) => type === 'mission.summary' && data.type === type && data.mission.id === missionId))
      assert.ok(parsed.some(({ type, data }) => type === 'message.completed' && data.type === type && data.missionId === missionId &&
        data.messageId === sent[i] && Number.isSafeInteger(data.seq)))
    }
    const cursor = buffer.split('\n\n').find(frame => frame.includes(sent[0]))?.match(/^id: (.+)$/m)?.[1]
    assert.ok(cursor)
    await reader.cancel()
    const resumed = await fetch(origin + '/v1/stream', { headers: { 'Last-Event-ID': cursor }, signal })
    const replay = resumed.body!.pipeThrough(new TextDecoderStream()).getReader()
    const extra = await (await post('/v1/missions/' + missions[0] + '/messages', { text: 'Añade otra alternativa' })).json()
    let second = ''
    while (!second.includes(extra.id)) second += (await replay.read()).value
    assert.ok(!second.includes(sent[0]))
    await replay.cancel()
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})

test('modelo guionizado aplica mensajes, solicita edición y se detiene al agotar el presupuesto', async () => {
  const runner = new RunnerService(config)
  const uid = 'user-a'
  const until = async (id: string, state: string) => {
    const deadline = Date.now() + 3000
    do {
      const mission = await runner.read(uid, id)
      if (mission?.state === state) return mission
      await new Promise(resolve => setTimeout(resolve, 20))
    } while (Date.now() < deadline)
    assert.fail('Misión no llegó a ' + state)
  }
  const correction = await runner.create(uid, 'corrige', input)
  const message = await runner.message(uid, correction.id, { text: 'Céntrate solo en opciones gratuitas', attachments: [] })
  await until(correction.id, 'completed')
  assert.ok((await runner.store.get<{ deliveredAt: number }>(runner.store.mission(uid, correction.id) + '/messages/' + message.id))?.deliveredAt)
  const corrected = await runner.store.events(uid, correction.id)
  assert.ok(corrected.some(e => e.type === 'plan.updated' && e.steps.some(step => step.title === message.text)))
  assert.ok(corrected.some(e => e.type === 'mission.completed' && e.summary.includes(message.text)))

  const approval = await runner.create(uid, 'aprobación', { ...input, goal: 'Enviar un correo a Ana' })
  await until(approval.id, 'waiting_user')
  const [item] = await runner.attention(uid)
  assert.equal(item.preview?.type === 'text' && item.preview.content, 'Hola Ana, el borrador está listo.')
  await assert.rejects(runner.resolve('otro', item.id, { choice: 'approve' }), /inexistente/)
  await runner.resolve(uid, item.id, { choice: 'approve', edit: 'Hola Ana, revisa el borrador.', remember: true })
  await until(approval.id, 'completed')
  assert.ok((await runner.store.events(uid, approval.id)).some(e => e.type === 'tool.completed' && e.summary === 'Hola Ana, revisa el borrador.'))
  assert.deepEqual((await runner.store.policies(uid)).map(policy => [policy.verb, policy.target]), [['send', 'ana@example.org']])
  assert.match((await runner.store.policies(uid))[0].argsDigest, /^[a-f0-9]{64}$/)

  const different = await runner.create(uid, 'otra-aprobación', { ...input, goal: 'Enviar otro correo a Ana' })
  await until(different.id, 'waiting_user')
  const [newItem] = await runner.attention(uid)
  assert.deepEqual(newItem.action, item.action)
  assert.notEqual(newItem.preview?.type === 'text' && newItem.preview.content, 'Hola Ana, revisa el borrador.')
  await runner.resolve(uid, newItem.id, { choice: 'reject' })
  await until(different.id, 'completed')

  const same = await runner.create(uid, 'misma-aprobación', { ...input, goal: 'Enviar el correo aprobado a Ana' })
  await runner.message(uid, same.id, { text: 'Hola Ana, revisa el borrador.', attachments: [] })
  await until(same.id, 'completed')
  assert.ok((await runner.store.events(uid, same.id)).some(event =>
    event.type === 'attention.resolved' && event.resolution.by === 'policy'))

  const budget = await runner.create(uid, 'coste', { ...input, goal: 'Comprueba presupuesto inflado' })
  assert.equal((await until(budget.id, 'waiting_user')).usage.costCents, runner.missionBudget)
  const [blocker] = await runner.attention(uid)
  assert.equal(blocker.title, 'Ampliar presupuesto')
  assert.ok((await runner.store.events(uid, budget.id)).some(e => e.type === 'usage.warning' && e.scope === 'mission'))
  await assert.rejects(runner.message(uid, budget.id, { text: 'Continúa', attachments: [] }), /pregunta del presupuesto/)
  await runner.resolve(uid, blocker.id, { choice: 'increase' })
  assert.equal((await until(budget.id, 'completed')).usage.budgetCents, 2 * runner.missionBudget)
})

test('atención recuerda a las 24 h y 3 días, pausa a los 14 días y no rechaza la solicitud', async () => {
  let now = 1
  const tasks: Parameters<RunnerJobs['enqueue']>[0][] = []
  const runner = new RunnerService(config, {
    enqueue: async task => { tasks.push(task) }, create: async () => {}, delete: async () => true,
  }, () => now)
  const uid = 'user-a', m = await runner.create(uid, 'approval', input)
  const launch = tasks[0]
  await runner.start(launch)
  await assert.rejects(runner.runnerSnapshot({ ...launch, seq: 2 }, m.jobToken!), /no está activa/)
  await assert.rejects(runner.runnerSnapshot(launch, '0'.repeat(64)), /no autorizada/)
  const item = { missionId: m.id, id: 'send', kind: 'approval' as const, title: '¿Envío este correo?', state: 'open' as const,
    createdAt: now, canRemember: true, action: { verb: 'send', target: 'ana@example.org', summary: 'Enviar un correo a Ana', risks: ['send' as const] },
    options: [{ id: 'approve', label: 'Aprobar', style: 'primary' as const }] }
  await runner.checkpoint(launch, m.jobToken!, { checkpointId: 'turno-1', events: [{ type: 'attention.requested', item }] })
  await assert.rejects(runner.resolve(uid, item.id, { choice: 'approve', remember: true }), /acción verificada/)
  assert.deepEqual(await runner.store.policies(uid), [])
  for (const days of [1, 3, 14]) {
    now = 1 + days * 86_400_000
    await runner.sweep()
    await runner.sweep()
  }
  assert.equal((await runner.read(uid, m.id))?.state, 'paused')
  assert.equal((await runner.attention(uid))[0].state, 'open')
  assert.deepEqual(await runner.inbox(uid), [])
  const events = await runner.store.events(uid, m.id)
  assert.deepEqual(events.flatMap(event => event.type === 'attention.reminded' ? [event.afterDays] : []), [1, 3])
  assert.ok(events.some(event => event.type === 'mission.paused' && event.reason === 'no_response'))
})

test('el presupuesto diario suma misiones del mismo usuario sin cobrar dos veces un turno', async () => {
  const settings = loadConfig({ ...config.env, NEXO_RUNNER_DAILY_BUDGET_CENTS: '100' })
  const tasks: Parameters<RunnerJobs['enqueue']>[0][] = []
  const runner = new RunnerService(settings, { enqueue: async task => { tasks.push(task) },
    create: async () => {}, delete: async () => true })
  const first = await runner.create('user-a', 'first', input)
  const second = await runner.create('user-a', 'second', input)
  for (const task of tasks) await runner.start(task)
  // 25.000 de salida de Opus 5.5 (20 $/M, MODELS) = 50 céntimos: dos turnos llenan el tope diario de 100.
  const half = { inputTokens: 0, outputTokens: 25_000, cachedTokens: 0 }
  const result = await runner.recordTurn(tasks[0], first.jobToken!, 'turn-1', half)
  assert.equal(result.continue, true)
  assert.deepEqual(await runner.recordTurn(tasks[0], first.jobToken!, 'turn-1', half), result)
  assert.equal((await runner.recordTurn(tasks[1], second.jobToken!, 'turn-2', half)).continue, false)
  assert.equal((await runner.attention('user-a'))[0].title, 'Ampliar presupuesto')
  await runner.checkpoint(tasks[1], second.jobToken!, { checkpointId: 'guardar', sessionRef: 'sesion-en-espera' })
  assert.equal((await runner.read('user-a', second.id))?.sessionRef, 'sesion-en-espera')
  const other = await runner.create('user-b', 'third', input)
  await runner.start(tasks[2])
  assert.equal((await runner.recordTurn(tasks[2], other.jobToken!, 'turn-3', half)).continue, true)
})

test('cobra creación de caché a su tarifa y conserva la idempotencia del turno', async () => {
  const tasks: Parameters<RunnerJobs['enqueue']>[0][] = []
  const runner = new RunnerService(config, { enqueue: async task => { tasks.push(task) },
    create: async () => {}, delete: async () => true })
  const mission = await runner.create('cache-user', 'cached-turn', { ...input, quality: 'maxima' })
  await runner.start(tasks[0])
  const usage = { inputTokens: 8000, outputTokens: 2000, cachedTokens: 3000, cacheCreationTokens: 4000 }
  const first = await runner.recordTurn(tasks[0], mission.jobToken!, 'cache-turn', usage)
  assert.deepEqual(await runner.recordTurn(tasks[0], mission.jobToken!, 'cache-turn', usage), first)
  // Opus 5.5 según MODELS: 1.000 sin caché × 4 $ + 2.000 de salida × 20 $ + 3.000 leídos × 0,20 $ + 4.000 escritos × 5 $ (por millón).
  assert.deepEqual((await runner.read('cache-user', mission.id))?.usage, {
    inputTokens: 8000, outputTokens: 2000, cachedTokens: 3000, costCents: 6.46, budgetCents: 500,
  })
  await assert.rejects(runner.recordTurn(tasks[0], mission.jobToken!, 'invalid-cache', { ...usage, cachedTokens: 7000 }), /no es válido/)
})

test('P03 · I-B1: cada llamada deja su registro model.call con modelo, esfuerzo, latencia y coste, y suma al recibo de su modelo', async t => {
  const logged: Record<string, unknown>[] = []
  t.mock.method(console, 'log', (line: unknown) => { try { const v = JSON.parse(String(line)); if (v.event === 'model.call') logged.push(v) } catch { /* otra traza */ } })
  const tasks: Parameters<RunnerJobs['enqueue']>[0][] = []
  const runner = new RunnerService(config, { enqueue: async task => { tasks.push(task) }, create: async () => {}, delete: async () => true })
  const mission = await runner.create('calls-user', 'calls', { ...input, quality: 'maxima' })
  await runner.start(tasks[0])
  const call = { effort: 'high', latencyMs: 1234, stopReason: 'end_turn', retries: 1, status: 200 }
  await runner.recordTurn(tasks[0], mission.jobToken!, 'model:a', { inputTokens: 10_000, outputTokens: 1000, cachedTokens: 0 }, call)
  await runner.recordTurn(tasks[0], mission.jobToken!, 'model:a', { inputTokens: 10_000, outputTokens: 1000, cachedTokens: 0 }, call)
  await runner.recordTurn(tasks[0], mission.jobToken!, 'model:b', { inputTokens: 5000, outputTokens: 0, cachedTokens: 5000 })
  assert.equal(logged.length, 2, 'un turno repetido no registra ni cobra dos veces')
  assert.deepEqual(logged[0], { event: 'model.call', missionId: mission.id, turnId: 'model:a', thread: 'mision', model: 'scripted',
    effort: 'high', inputTokens: 10_000, outputTokens: 1000, cachedTokens: 0, cacheCreationTokens: 0, latencyMs: 1234,
    stopReason: 'end_turn', retries: 1, costCents: 6 })
  assert.equal(logged[1].effort, 'default')
  const stored = await runner.read('calls-user', mission.id) as unknown as { receipts?: Record<string, { calls: number; costMicroCents: number }>; usage: { costCents: number } }
  assert.deepEqual(stored.receipts?.scripted, { calls: 2, inputTokens: 15_000, outputTokens: 1000, cachedTokens: 5000, costMicroCents: 6_100_000 })
  assert.equal(stored.usage.costCents, 6.1)
})

test('pausa y cancelación retiran el Job y la reanudación invalida el token anterior', async () => {
  const tasks: Parameters<RunnerJobs['enqueue']>[0][] = []
  const deleted: number[] = []
  const runner = new RunnerService(config, {
    enqueue: async task => { tasks.push(task) },
    create: async () => {},
    delete: async (_id, seq) => { deleted.push(seq); return true },
  })
  const mission = await runner.create('user-a', 'control', input)
  await runner.start(tasks[0])
  await runner.control('user-a', mission.id, 'pause')
  assert.equal((await runner.read('user-a', mission.id))?.control, 'pause')
  await runner.checkpoint(tasks[0], mission.jobToken!, { checkpointId: 'sigterm', sessionRef: 'guardada' })
  await runner.control('user-a', mission.id, 'resume')
  await runner.start(tasks[1])
  assert.equal((await runner.read('user-a', mission.id))?.sessionRef, 'guardada')
  await assert.rejects(runner.checkpoint(tasks[0], mission.jobToken!, { checkpointId: 'antiguo' }), /no autorizada/)
  await runner.control('user-a', mission.id, 'cancel')
  assert.equal((await runner.read('user-a', mission.id))?.state, 'cancelled')
  assert.deepEqual(deleted, [1, 2])
})
