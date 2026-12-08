// P25 · El manifiesto de hilos: la API lo guarda tal cual lo manda el Runner (validado) y nunca en ejecuciones de rutina.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEV19_AVAILABLE, planTeam, teamManifest } from '../../packages/contracts/src/router.ts'
import { loadConfig } from './config.ts'
import type { RunnerJobs } from './runner-jobs.ts'
import { RunnerService } from './runner-service.ts'
import { checkpointInput } from './routes/runner-input.ts'

const config = loadConfig({ NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory', NEXO_ENGINE: 'runner',
  NPM_REGISTRY: 'https://nexo-agente-npm-proxy.nexo-agente-runner.svc.cluster.local:8443',
  NEXO_RUNNER_STORE_URL: 'https://nexo-agente-api.nexo-agente-runner.svc.cluster.local:8443' })
const jobs: RunnerJobs = { async enqueue() {}, async create() {}, async delete() { return true } }
const input = { goal: 'Busca hoteles en Oviedo del 12 al 16 por menos de 100 €', quality: 'rapida' as const, attachments: [] }

test('P25: `team.updated` se valida y queda en la misión; una ejecución de rutina no lleva equipo', async () => {
  const runner = new RunnerService(config, jobs)
  const uid = 'p25'
  const team = teamManifest(planTeam(input.goal, { available: [...DEV19_AVAILABLE] }))
  const parsed = checkpointInput.parse({ checkpointId: 'c1', events: [{ type: 'team.updated', team }] })
  const mission = await runner.create(uid, 'p25-team', input)
  await runner.start({ userId: uid, missionId: mission.id, seq: 1 })
  const token = (await runner.read(uid, mission.id))!.jobToken!
  await runner.checkpoint({ userId: uid, missionId: mission.id, seq: 1 }, token, parsed as never)
  const stored = (await runner.read(uid, mission.id))!
  assert.deepEqual(stored.team, team)
  const snapshot = await runner.runnerSnapshot({ userId: uid, missionId: mission.id, seq: 1 }, token)
  assert.deepEqual((snapshot.mission as { team?: unknown }).team, team, 'el Runner lo recibe para reanudar')
  // Forma inválida: modelo fuera de la tabla, fase actual fuera del manifiesto o traspaso demasiado largo.
  for (const bad of [{ ...team, phases: [{ ...team.phases[0], model: 'gpt-x' }] }, { ...team, current: 9 },
    { ...team, phases: [{ ...team.phases[0], handoff: 'x'.repeat(4001) }] }])
    assert.equal(checkpointInput.safeParse({ checkpointId: 'c2', events: [{ type: 'team.updated', team: bad }] }).success, false)
  const routine = await runner.create(uid, 'automation:p25', input, 'routine')
  await runner.start({ userId: uid, missionId: routine.id, seq: 1 })
  const routineToken = (await runner.read(uid, routine.id))!.jobToken!
  await assert.rejects(runner.checkpoint({ userId: uid, missionId: routine.id, seq: 1 }, routineToken, { checkpointId: 'c3', events: [{ type: 'team.updated', team }] }),
    /rutina no lleva equipo/)
})
