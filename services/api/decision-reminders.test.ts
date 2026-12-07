import assert from 'node:assert/strict'
import { test } from './test-fixture.ts'
import { Engine } from './engine.ts'
import { MemoryStore } from './store.ts'
import type { Model } from './model.ts'

const day = 86_400_000
async function pending() {
  const store = new MemoryStore()
  let now = 1000, executions = 0
  const model: Model = {
    plan: async () => [{ id: 'send', title: 'Enviar', instruction: 'Enviar el informe aprobado', tool: 'draft', dependsOn: [], risks: ['irreversible'] }],
    run: async () => { executions++; return 'Enviado' }, expand: async () => { throw new Error('Not used') },
    reply: async () => 'Respuesta', verify: async () => ({ ok: true, reason: 'Verificado' }),
  }
  const engine = new Engine(store, model, () => now)
  const { id } = await engine.create('pending', { goal: 'Enviar el informe' })
  await engine.work(id)
  await engine.work(id)
  return { store, engine, id, setDay: (value: number) => { now = 1000 + day * value }, executions: () => executions }
}

test('las 24 horas renuevan el recordatorio, nunca rechazan ni ejecutan', async () => {
  const { engine, store, id, setDay, executions } = await pending()
  setDay(1)
  await engine.tick()
  const mission = (await store.read(id))!
  assert.equal(mission.state, 'waiting')
  assert.equal(mission.decisions[0].choice, undefined)
  assert.equal(mission.decisions[0].expiresAt, 1000 + day * 2)
  assert.equal(mission.steps.send.state, 'waiting')
  assert.equal(mission.events.filter(event => event.type === 'decision.reminded').length, 1)
  assert.equal(executions(), 0)
})

test('tras catorce días pausa sin rechazar y la respuesta tardía permite continuar', async () => {
  const { engine, store, id, setDay, executions } = await pending()
  for (let i = 1; i <= 14; i++) { setDay(i); await engine.tick() }
  const paused = (await store.read(id))!
  assert.equal(paused.state, 'waiting')
  assert.equal(paused.nextRunAt, null)
  assert.equal(paused.block?.message, 'En pausa por falta de respuesta')
  assert.equal(paused.decisions[0].choice, undefined)
  assert.equal(executions(), 0)
  setDay(30)
  await engine.resolve(id, 'send', paused.decisions[0].version, 'approve')
  await engine.tick()
  await engine.tick()
  const completed = (await store.read(id))!
  assert.equal(completed.state, 'completed')
  assert.equal(completed.block, undefined)
  assert.equal(executions(), 1)
})

test('las decisiones antiguas sin requestedAt conservan la fecha inicial', async () => {
  const { engine, store, id, setDay } = await pending()
  await store.change(id, mission => { delete mission!.decisions[0].requestedAt; return { value: undefined, mission } })
  setDay(1)
  await engine.tick()
  assert.equal((await store.read(id))!.decisions[0].requestedAt, 1000)
  setDay(14)
  await engine.tick()
  assert.equal((await store.read(id))!.block?.kind, 'inactivity')
})

test('solo un rechazo explícito rechaza; una versión obsoleta nunca aprueba', async () => {
  const { engine, store, id, setDay, executions } = await pending()
  setDay(20)
  const version = (await store.read(id))!.decisions[0].version
  await assert.rejects(engine.resolve(id, 'send', version + 1, 'approve'), /La decisión cambió/)
  await assert.rejects(engine.resolve(id, 'send', version, 'approve', true), /Revisa esta decisión en Nexo/)
  await engine.resolve(id, 'send', version, 'reject')
  const rejected = (await store.read(id))!
  assert.equal(rejected.state, 'failed')
  assert.equal(rejected.decisions[0].choice, 'reject')
  assert.equal(executions(), 0)
})
