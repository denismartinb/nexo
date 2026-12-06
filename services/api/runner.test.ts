import assert from 'node:assert/strict'
import { once } from 'node:events'
import { gzipSync } from 'node:zlib'
import { test } from 'node:test'
import express from 'express'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { buildRunnerJob, type RunnerJobs } from './runner-jobs.ts'
import { RunnerService } from './runner-service.ts'
import { createServices } from './services.ts'
import { registerRunner } from './routes/runner.ts'
import { registerMissions } from './routes/missions.ts'
import { asUser } from './user-context.ts'

const config = loadConfig({ NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENGINE: 'runner',
  NPM_REGISTRY: 'https://nexo-agente-npm-proxy.nexo-agente-runner.svc.cluster.local:8443',
  NEXO_RUNNER_STORE_URL: 'https://nexo-agente-api.nexo-agente-runner.svc.cluster.local:8443' })
const input = { goal: 'Compara tres opciones', quality: 'rapida' as const, attachments: [] }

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
  assert.deepEqual(new Uint8Array(await (await call(object(2), undefined, resumed)).arrayBuffer()), archive)
  assert.deepEqual(await (await effect({ id: 'save' }, resumed, 2)).json(), { state: 'pending' })
  assert.deepEqual(await (await effect({ id: 'save', result: { text: 'Guardado' } }, resumed, 2)).json(), { state: 'done', result: { text: 'Guardado' } })
})

test('arranque idempotente, Job aislado y bloqueo tras tres relanzamientos sin progreso', async () => {
  let now = 0
  const launched: Parameters<RunnerJobs['enqueue']>[0][] = []
  const jobs: Parameters<RunnerJobs['create']>[0][] = []
  const deleted: number[] = []
  const runner = new RunnerService(config, {
    enqueue: async launch => { launched.push(launch) },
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
  assert.equal(job.spec.template.spec.containers[0].resources.requests.memory, '4Gi')
  assert.equal(job.spec.template.spec.containers[0].resources.limits.memory, '4Gi')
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
    await runner.start(task)
  }
  now += 300_000
  await runner.sweep()
  assert.equal((await runner.read(uid, mission.id))?.state, 'waiting_user')
  assert.deepEqual((await runner.attention(uid)).map(item => item.kind), ['blocker'])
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
  await assert.rejects(runner.message(uid, budget.id, { text: 'Continúa', attachments: [] }), /Amplía el presupuesto/)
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
  const half = { inputTokens: 0, outputTokens: 20_000, cachedTokens: 0 }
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
