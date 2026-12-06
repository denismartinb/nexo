import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { buildRunnerJob, type RunnerJobs } from './runner-jobs.ts'
import { RunnerService } from './runner-service.ts'

const config = loadConfig({ NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENGINE: 'runner' })
const input = { goal: 'Compara tres opciones', quality: 'rapida' as const, attachments: [] }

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
  assert.equal(job.metadata.namespace, 'nexo-workspace')
  assert.equal(job.spec.template.spec.runtimeClassName, 'gvisor')
  assert.equal(job.spec.template.spec.automountServiceAccountToken, false)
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
    'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID(),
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
    await Promise.all(missions.map(async id => assert.equal((await post('/v1/missions/' + id + '/messages', { text: 'Solo opciones gratuitas' })).status, 202)))
    let buffer = ''
    while (!missions.every(id => buffer.includes('id: ' + id + ':1'))) buffer += (await reader.read()).value
    assert.match(buffer, /event: counters/)
    await reader.cancel()
    const resumed = await fetch(origin + '/v1/stream', { headers: { 'Last-Event-ID': missions[0] + ':1' }, signal })
    const replay = resumed.body!.pipeThrough(new TextDecoderStream()).getReader()
    await post('/v1/missions/' + missions[0] + '/messages', { text: 'Añade otra alternativa' })
    let second = ''
    while (!second.includes('id: ' + missions[0] + ':2')) second += (await replay.read()).value
    assert.ok(!second.includes('id: ' + missions[0] + ':1'))
    await replay.cancel()
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
