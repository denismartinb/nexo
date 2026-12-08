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

test('P18: herramientas mínimas: solo lectura y solo de lo concedido; lo demás no espera aprobación', async () => {
  const { unattendedRefusal, unattendedProviders } = await import('./routine-permissions.ts')
  const { evaluateConnectorPolicy } = await import('./connectors/manifest.ts')
  const grants = new Set(['gmail'])
  const read = evaluateConnectorPolicy('gmail.search', { query: 'factura' }, { untrustedContent: true })
  assert.equal(unattendedRefusal('gmail.search', read, grants), undefined)
  const send = evaluateConnectorPolicy('gmail.send', { to: ['jefe@example.com'], subject: 'S', body: 'B' }, { untrustedContent: true })
  assert.match(unattendedRefusal('gmail.send', send, grants)?.text ?? '', /no hago acciones fuera de Nexo/)
  const calendar = evaluateConnectorPolicy('calendar.list', {}, { untrustedContent: true })
  assert.match(unattendedRefusal('calendar.list', calendar, grants)?.text ?? '', /no tiene permiso/)
  assert.deepEqual([...unattendedProviders(['gmail', 'google_calendar'], grants)], ['gmail'])
})

test('P18: lo concedido se guarda al crear, se conserva al editar y un disparo por Gmail concede leer Gmail; el agente no concede', async () => {
  const { routineGrantsFor } = await import('./automations.ts')
  const base = { title: 'T', instruction: 'I', timezone: 'Europe/Madrid', trigger: { kind: 'cron' as const, expression: '0 8 * * *' } }
  assert.deepEqual(routineGrantsFor({ ...base, grants: ['google_drive'] }), ['google_drive'])
  assert.deepEqual(routineGrantsFor(base, { grants: ['slack'] } as never), ['slack'], 'una edición sin permisos conserva los de antes')
  assert.deepEqual(routineGrantsFor({ ...base, grants: [] }, { grants: ['slack'] } as never), [], 'quitarlos todos también vale')
  assert.deepEqual(routineGrantsFor({ ...base, trigger: { kind: 'event', source: 'gmail' } }), ['gmail'])
})

test('P18: reparto estable de las rutinas de la misma hora sin saltarse la de hoy', async () => {
  const { scheduledAt, spreadFor, SPREAD_MAX_MS } = await import('./automation-types.ts')
  const ids = ['a', 'b', 'c', 'd', 'e'].map(c => '00000000-0000-4000-8000-00000000000' + c)
  const spreads = ids.map(spreadFor)
  assert.ok(spreads.every(ms => ms >= 0 && ms < SPREAD_MAX_MS && ms % 1000 === 0))
  assert.ok(new Set(spreads).size > 1, 'no arrancan todas a la vez')
  assert.equal(spreadFor(ids[0]), spreads[0], 'siempre el mismo retraso para la misma rutina')
  const eight = Date.UTC(2026, 11, 8, 7) // 8:00 en Madrid
  const rule = { id: ids[0], userId: 'u', revision: 1, title: 'T', instruction: 'I', timezone: 'Europe/Madrid', createdAt: 0, active: true, nextAt: null,
    trigger: { kind: 'cron', expression: '0 8 * * *' }, action: { kind: 'mission', goal: 'I' }, spreadMs: 120_000 } as never
  assert.equal(scheduledAt(rule, eight + 60_000), eight + 120_000, 'a las 8:01 la de hoy (8:02) aún no ha pasado')
  assert.equal(scheduledAt(rule, eight + 120_000), eight + 86_400_000 + 120_000)
})
