import assert from 'node:assert/strict'
import test from 'node:test'
import { persistBrowserCapture } from './browser-captures.ts'
import { Engine } from './engine.ts'
import { Problem, type Mission } from './mission.ts'
import { missionSignals, observeModelUsage, runnerMission, runnerTraceEnv, traceHeaders, traceMission, traceRequest, withModelUsage } from './observability.ts'
import { ScriptedModel } from './scripted-model.ts'
import { MemoryStore } from './store.ts'
import { asUser } from './user-context.ts'

const id = 'a'.repeat(64)
const fixture = (): Mission => ({
  id, userId: 'identity:uid', goal: 'Privado', requestHash: 'test', state: 'queued',
  createdAt: 1000, nextRunAt: 1000, attempts: 0, plan: [], steps: {}, decisions: [], chat: [],
  events: [{ id: 1, at: 1000, type: 'mission.requested' }],
})

test('las señales operativas solo incluyen cambios persistidos y sus tiempos', () => {
  const previous = fixture()
  const current: Mission = {
    ...previous, state: 'completed', firstResponseRecorded: true,
    decisions: [{ id: 'd', stepId: 'step', version: 1, requestedAt: 1000, expiresAt: 5000, choice: 'approve' }],
    events: [...previous.events,
      { id: 2, at: 1100, type: 'step.retrying', detail: 'Contenido privado' },
      { id: 3, at: 1400, type: 'decision.resolved', detail: 'step' },
      { id: 4, at: 1450, type: 'usage.updated', costDeltaUsd: 0.0004 },
      { id: 5, at: 1500, type: 'runner.heartbeat_stale' },
      { id: 6, at: 1700, type: 'mission.completed' }],
  }
  assert.deepEqual(missionSignals(previous, current), [
    { seq: 6, event: 'mission.state_changed', state: 'completed' },
    { seq: 6, event: 'mission.completed', durationMs: 700, retryCount: 2 },
    { seq: 6, event: 'mission.first_response', firstResponseMs: 700 },
    { seq: 3, event: 'attention.resolved', waitMs: 400 },
    { seq: 4, event: 'usage.updated', costDeltaUsd: 0.0004 },
    { seq: 5, event: 'runner.heartbeat_stale' },
  ])
  assert.deepEqual(missionSignals(current, current), [])
})

test('el vigilante registra un episodio por concesión vencida, no por sondeo', async () => {
  const store = new MemoryStore()
  const engine = new Engine(store, () => new ScriptedModel(), () => 2000)
  await asUser({ uid: 'identity:uid', email: '' }, async () => {
    await store.change(id, () => ({ value: null, mission: { ...fixture(), state: 'running',
      attempts: 3, lease: { id: 'runner', until: 1500 },
      activity: { phase: 'planning', startedAt: 1000, heartbeatAt: 1200, stepIds: [] } } }))
    await engine.work(id)
    await engine.work(id)
    const mission = (await store.read(id))!
    assert.equal(mission.state, 'waiting')
    assert.equal(mission.events.filter(row => row.type === 'runner.heartbeat_stale').length, 1)
  })
})

test('el contexto de trazas y coste se conserva en el trabajo asíncrono y hacia el runner', async () => {
  const trace = '1'.repeat(32)
  await new Promise<void>((resolve, reject) => traceRequest(`00-${trace}-${'2'.repeat(16)}-01`, undefined, () => {
    traceMission('test-project', id, async () => {
      assert.match(traceHeaders().traceparent!, new RegExp('^00-' + trace + '-[a-f0-9]{16}-01$'))
      runnerMission(fixture())
      const env = Object.fromEntries(runnerTraceEnv().map(({ name, value }) => [name, value]))
      assert.equal(env.NEXO_TRACE_PARENT, traceHeaders().traceparent)
      assert.equal(env.NEXO_TRACE_MISSION, id)
      assert.equal(env.NEXO_TRACE_SEQ, '1')
      const calls: unknown[] = []
      await withModelUsage(async (...usage) => { calls.push(usage) }, async () => observeModelUsage('opus', 12, 7))
      assert.deepEqual(calls, [['opus', 12, 7]])
    }, false).then(resolve, reject)
  }))
  assert.deepEqual(traceHeaders(), {})
})

test('la captura usa el prefijo de misión y es idempotente por revisión', async () => {
  const objects = { async put(...args: unknown[]) {
    assert.deepEqual(args, [`captures/${id}/4.jpeg.b64`, '/9j/', 'text/plain; charset=us-ascii', '0'])
    throw new Problem(409, 'ya existe')
  } }
  await persistBrowserCapture(objects, id, { revision: 4, jpeg: '/9j/' })
  await persistBrowserCapture(objects, id, { revision: 5, jpeg: 'YQ==' })
  await persistBrowserCapture(objects, '../no', { revision: 4, jpeg: '/9j/' })
})
