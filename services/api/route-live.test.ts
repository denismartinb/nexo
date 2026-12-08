import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import type { MissionMessage } from '@nexo/contracts'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import type { RunnerJobs } from './runner-jobs.ts'
import { RunnerService } from './runner-service.ts'

const env = { NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENGINE: 'runner',
  NPM_REGISTRY: 'https://nexo-agente-npm-proxy.nexo-agente-runner.svc.cluster.local:8443',
  NEXO_RUNNER_STORE_URL: 'https://nexo-agente-api.nexo-agente-runner.svc.cluster.local:8443' }
const config = loadConfig(env)
const goal = (text: string) => ({ goal: text, quality: 'rapida' as const, attachments: [] })

/** Cola que no arranca nada sola: el arranque en frío del Runner se simula llamando a `start` y `runnerSnapshot`. */
function quietJobs() {
  const deleted: number[] = []
  const jobs: RunnerJobs = { async enqueue() {}, async create() {}, async delete(_id, seq) { deleted.push(seq); return true } }
  return { jobs, deleted }
}

async function completed(runner: RunnerService, uid: string, key: string, text: string, result: string) {
  const m = await runner.create(uid, key, goal(text))
  await runner.start({ userId: uid, missionId: m.id, seq: 1 })
  const started = (await runner.read(uid, m.id))!
  await runner.checkpoint({ userId: uid, missionId: m.id, seq: 1 }, started.jobToken!, { checkpointId: 'done-' + key,
    events: [{ type: 'mission.completed', summary: result, artifactIds: [] }] })
  const done = (await runner.read(uid, m.id))!
  assert.equal(done.state, 'completed')
  return done
}

test('P15 · E-H2: «Es otra cosa» antes de que el Runner lea el mensaje deja la misión como estaba', async () => {
  let now = 1_000_000
  const { jobs, deleted } = quietJobs()
  const runner = new RunnerService(config, jobs, () => now)
  const uid = 'p15-move'
  const hotels = await completed(runner, uid, 'move-1', 'Busca hoteles en Oviedo del 12 al 16 para 3 personas', 'Tres hoteles')
  now += 60_000
  const sent = await runner.message(uid, hotels.id, { text: 'Busca vuelos de Madrid a Oviedo el 12', attachments: [] }, 'move-message-1')
  const queued = (await runner.read(uid, hotels.id))!
  assert.equal(queued.state, 'queued')
  assert.equal(queued.relaunch?.messageId, sent.id)
  assert.equal(queued.lastUserTurnAt, now)
  // Arranca el trabajo (Cloud Tasks) pero el pod aún no ha leído nada: sigue siendo retirable.
  await runner.start({ userId: uid, missionId: hotels.id, seq: queued.launchSeq })
  assert.equal((await runner.read(uid, hotels.id))!.state, 'running')

  const moved = await runner.moveMessage(uid, hotels.id, sent.id, 'nueva')
  assert.equal(moved.retracted, true)
  const after = (await runner.read(uid, hotels.id))!
  assert.equal(after.state, 'completed', 'la original vuelve a su estado')
  assert.equal(after.lastUserTurnAt, hotels.lastUserTurnAt, 'y a su último turno: no gana recencia')
  assert.deepEqual(after.recentTurns ?? [], hotels.recentTurns ?? [])
  assert.equal(after.relaunch, undefined)
  assert.equal(after.jobToken, undefined)
  assert.ok(after.launchSeq > queued.launchSeq, 'el trabajo en marcha queda invalidado')
  assert.ok(deleted.includes(queued.launchSeq), 'y su ejecución se borra')
  const message = (await runner.store.get<MissionMessage>(runner.store.mission(uid, hotels.id) + '/messages/' + sent.id))!
  assert.equal(message.text, '', 'la original no conserva el turno')
  assert.equal(message.movedTo, 'nueva')
  assert.notEqual(message.deliveredAt, undefined, 'nunca se entregará')
  const events = await runner.store.events(uid, hotels.id)
  assert.ok(events.some(e => e.type === 'message.moved' && e.messageId === sent.id))
  // El pod que llega tarde no puede leer la misión.
  await assert.rejects(() => runner.runnerSnapshot({ userId: uid, missionId: hotels.id, seq: queued.launchSeq }, queued.jobToken!))
  // Idempotente con el mismo destino.
  assert.deepEqual(await runner.moveMessage(uid, hotels.id, sent.id, 'nueva'), { retracted: true })
})

test('P15: si el Runner ya leyó el mensaje, o la misión estaba trabajando, no se retira', async () => {
  const { jobs } = quietJobs()
  const runner = new RunnerService(config, jobs, () => 2_000_000)
  const uid = 'p15-read'
  const hotels = await completed(runner, uid, 'read-1', 'Busca hoteles en Oviedo', 'Tres hoteles')
  const sent = await runner.message(uid, hotels.id, { text: 'Y si somos 4?', attachments: [] }, 'read-message-1')
  const queued = (await runner.read(uid, hotels.id))!
  await runner.start({ userId: uid, missionId: hotels.id, seq: queued.launchSeq })
  const snapshot = await runner.runnerSnapshot({ userId: uid, missionId: hotels.id, seq: queued.launchSeq }, queued.jobToken!)
  assert.equal(snapshot.messages.at(-1)?.text, 'Y si somos 4?')
  assert.equal((await runner.read(uid, hotels.id))!.relaunch, undefined, 'leerlo cierra la ventana')
  assert.deepEqual(await runner.moveMessage(uid, hotels.id, sent.id, 'otra'), { retracted: false })
  assert.equal((await runner.read(uid, hotels.id))!.state, 'running')
  // Un segundo mensaje mientras trabaja: no relanza, no es retirable.
  const second = await runner.message(uid, hotels.id, { text: 'Busca también en Gijón', attachments: [] }, 'read-message-2')
  assert.deepEqual(await runner.moveMessage(uid, hotels.id, second.id, 'otra'), { retracted: false })
  const kept = (await runner.store.get<MissionMessage>(runner.store.mission(uid, hotels.id) + '/messages/' + second.id))!
  assert.equal(kept.text, 'Busca también en Gijón')
  await assert.rejects(() => runner.moveMessage(uid, hotels.id, 'user-inexistente', 'otra'), { status: 404 })
})

test('P15: un mensaje nuevo cierra la ventana del anterior (no se queda ninguno sin entregar)', async () => {
  const { jobs } = quietJobs()
  const runner = new RunnerService(config, jobs, () => 3_000_000)
  const uid = 'p15-two'
  const hotels = await completed(runner, uid, 'two-1', 'Busca hoteles en Oviedo', 'Tres hoteles')
  const first = await runner.message(uid, hotels.id, { text: 'Y si somos 4?', attachments: [] }, 'two-message-1')
  await runner.message(uid, hotels.id, { text: 'Y con desayuno', attachments: [] }, 'two-message-2')
  assert.deepEqual(await runner.moveMessage(uid, hotels.id, first.id, 'otra'), { retracted: false })
  assert.equal((await runner.read(uid, hotels.id))!.state, 'queued')
})

test('P15: «nueva» con contextFrom lleva el objetivo y el resultado de la anterior; una ajena se ignora', async () => {
  const { jobs } = quietJobs()
  const runner = new RunnerService(config, jobs, () => 4_000_000)
  const uid = 'p15-context'
  const hotels = await completed(runner, uid, 'ctx-1', 'Busca hoteles en Oviedo del 12 al 16', 'Hotel Vetusta, 92 € por noche')
  const other = await completed(runner, 'p15-otro', 'ctx-x', 'Secreto de otro usuario', 'nada')
  const next = await runner.create(uid, 'ctx-2', { ...goal('Busca vuelos de Madrid a Oviedo el 12'), contextFrom: hotels.id })
  assert.equal(next.contextFrom, hotels.id)
  await runner.start({ userId: uid, missionId: next.id, seq: 1 })
  const started = (await runner.read(uid, next.id))!
  const snapshot = await runner.runnerSnapshot({ userId: uid, missionId: next.id, seq: 1 }, started.jobToken!)
  assert.match(snapshot.context ?? '', /Busca hoteles en Oviedo del 12 al 16/)
  assert.match(snapshot.context ?? '', /Hotel Vetusta/)
  const foreign = await runner.create(uid, 'ctx-3', { ...goal('Otra cosa'), contextFrom: other.id })
  assert.equal(foreign.contextFrom, undefined)
})

async function withApp(extra: Record<string, string>, work: (base: string) => Promise<void>) {
  const server = createApp(loadConfig({ ...env, ...extra })).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const quiet = console.log
  console.log = (line: unknown, ...rest: unknown[]) => { if (!(typeof line === 'string' && line.startsWith('{"event":"router.'))) quiet(line, ...rest) }
  try { await work('http://127.0.0.1:' + (server.address() as { port: number }).port) }
  finally { console.log = quiet; await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
}
const post = (base: string, path: string, body: unknown, key: string) => fetch(base + path, { method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(body) })

test('P15 · HTTP: con router.live la decisión se aplica y trae el título; «Es otra cosa» crea la nueva una sola vez', async () => {
  await withApp({}, async base => {
    const created = await (await post(base, '/v1/missions', { goal: 'Busca hoteles en Oviedo', quality: 'rapida' }, 'p15-http-off-0001')).json()
    const sent = await (await post(base, '/v1/missions/' + created.id + '/messages', { text: 'Y si somos 4?' }, 'p15-http-off-0002')).json()
    const off = await post(base, '/v1/missions/' + created.id + '/messages/' + sent.id + '/elsewhere', {}, 'p15-http-off-0003')
    assert.equal(off.status, 404, 'sin router.live no existe')
  })
  await withApp({ NEXO_FLAGS: 'router.live=on' }, async base => {
    const first = await (await post(base, '/v1/missions', { goal: 'Busca hoteles en el centro de Oviedo del 12 al 16 para 3 personas', quality: 'rapida' }, 'p15-http-live-0001')).json()
    const routed = await (await post(base, '/v1/route', { text: 'Y si somos 4?' }, 'p15-http-live-0002')).json()
    assert.equal(routed.apply, true)
    assert.equal(routed.decision.kind, 'continue')
    assert.deepEqual(routed.targets.map((t: { id: string }) => t.id), [first.id])
    assert.match(routed.targets[0].title, /Oviedo/)
    const sent = await (await post(base, '/v1/missions/' + first.id + '/messages', { text: 'Y si somos 4?' }, 'p15-http-live-0003')).json()
    const moved = await post(base, '/v1/missions/' + first.id + '/messages/' + sent.id + '/elsewhere', {}, 'p15-http-live-0004')
    assert.equal(moved.status, 201)
    const body = await moved.json()
    assert.notEqual(body.mission.id, first.id)
    assert.equal(typeof body.retracted, 'boolean')
    const again = await (await post(base, '/v1/missions/' + first.id + '/messages/' + sent.id + '/elsewhere', {}, 'p15-http-live-0004')).json()
    assert.equal(again.mission.id, body.mission.id, 'misma clave, misma misión nueva')
    const detail = await (await fetch(base + '/v1/missions/' + body.mission.id)).json()
    assert.equal(detail.goal, 'Y si somos 4?')
  })
})
