import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import type { RunnerJobs } from './runner-jobs.ts'
import { RunnerService } from './runner-service.ts'

const env = { NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory', NEXO_ENGINE: 'runner',
  NPM_REGISTRY: 'https://nexo-agente-npm-proxy.nexo-agente-runner.svc.cluster.local:8443',
  NEXO_RUNNER_STORE_URL: 'https://nexo-agente-api.nexo-agente-runner.svc.cluster.local:8443' }
const quietJobs = (): RunnerJobs => ({ async enqueue() {}, async create() {}, async delete() { return true } })
const proposal = { template: 'trip', title: 'Viaje', facts: ['Oviedo'] }

test('P18 · I-R2: una rutina desatendida arranca su ficha y termina sin «Empezar»; una misión normal no puede', async () => {
  const runner = new RunnerService(loadConfig(env), quietJobs())
  const uid = 'p18'
  async function run(key: string, unattended: boolean) {
    const m = await runner.create(uid, key, { goal: 'Rutina', quality: 'rapida', attachments: [] }, 'routine',
      { routineState: { id: 'r', revision: 1, mode: 'on', first: false, ...(unattended ? { unattended: true as const } : {}) } })
    await runner.start({ userId: uid, missionId: m.id, seq: 1 })
    const token = (await runner.read(uid, m.id))!.jobToken!
    const save = (id: string, events: unknown[]) => runner.checkpoint({ userId: uid, missionId: m.id, seq: 1 }, token, { checkpointId: id, events: events as never })
    await save(key + '-1', [{ type: 'mission.display', display: 'ficha', template: 'trip' }])
    return { m, save }
  }
  const lone = await run('desatendida', true)
  await lone.save('d-2', [{ type: 'ficha.proposed', proposal }])
  assert.equal((await runner.read(uid, lone.m.id))!.ficha?.status, 'proposed')
  await lone.save('d-3', [{ type: 'ficha.started' }])
  assert.equal((await runner.read(uid, lone.m.id))!.ficha?.status, 'running')
  await lone.save('d-4', [{ type: 'mission.completed', summary: 'Informe', artifactIds: [] }])
  assert.equal((await runner.read(uid, lone.m.id))!.state, 'completed')

  const watched = await run('atendida', false)
  await watched.save('a-1b', [{ type: 'ficha.proposed', proposal }])
  await assert.rejects(watched.save('a-2', [{ type: 'mission.completed', summary: 'Informe', artifactIds: [] }]), /confirmación/)
  await assert.rejects(watched.save('a-3', [{ type: 'ficha.started' }]), /confirmación/)
})

test('P18 · I-R3: tres fallos seguidos de una rutina desatendida la pausan; sin la bandera sigue activa', async () => {
  const quiet = console.log
  const events: Record<string, unknown>[] = []
  console.log = (line: unknown, ...rest: unknown[]) => { if (typeof line === 'string' && line.startsWith('{"event":"routine.')) events.push(JSON.parse(line)); else quiet(line, ...rest) }
  try {
    for (const flags of ['routine.state=on,routine.unattended=on', 'routine.state=on']) {
      const server = createApp(loadConfig({ ...env, NEXO_MODEL: 'scripted', NEXO_FLAGS: flags })).listen(0, '127.0.0.1')
      await once(server, 'listening')
      const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
      const send = (path: string, body: unknown) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = async (path: string) => (await fetch(base + path)).json()
      try {
        // «presupuesto inflado»: el modelo guionizado gasta todo el presupuesto en el primer turno.
        const routine = await (await send('/v1/routines', { title: 'Siempre falla', instruction: 'Informe con presupuesto inflado', trigger: { kind: 'cron', expression: '0 8 * * *' } })).json()
        for (let i = 1; i <= 3; i++) {
          assert.equal((await send('/v1/routines/' + routine.id + '/run', {})).status, 202)
          const end = Date.now() + 12_000
          while ((await json('/v1/routines/' + routine.id + '/state')).state?.runs.count !== i) {
            if (Date.now() > end) assert.fail('La ejecución ' + i + ' no terminó.')
            await delay(100)
          }
        }
        const state = (await json('/v1/routines/' + routine.id + '/state')).state
        assert.equal(state.runs.failuresInRow, 3)
        assert.equal(state.lastReport.outcome, 'budget')
        const active = (await json('/v1/routines')).find((r: { id: string }) => r.id === routine.id).active
        assert.equal(active, !flags.includes('unattended'), flags + ': ¿sigue activa?')
      } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
    }
  } finally { console.log = quiet }
  assert.ok(events.some(e => e.event === 'routine.paused' && e.failuresInRow === 3))
  assert.ok(events.some(e => e.event === 'routine.unattended' && e.mode === 'on'))
})
