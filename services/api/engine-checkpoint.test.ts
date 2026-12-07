import assert from 'node:assert/strict'
import { test } from './test-fixture.ts'
import { Engine } from './engine.ts'
import { MemoryStore } from './store.ts'
import type { Model } from './model.ts'
import type { Mission, Node } from './mission.ts'

const node = (id: string): Node => ({ id, title: id, instruction: 'Preparar el resultado', tool: 'draft', dependsOn: [], risks: [] })
function model(run: Model['run'], ids = ['first', 'second', 'third']): Model {
  return { plan: async () => ids.map(node), run, expand: async () => { throw new Error('Not used') },
    reply: async () => 'Respuesta', verify: async () => ({ ok: true, reason: 'Verificado' }) }
}

test('los pasos terminados sobreviven a una pérdida de proceso antes de finish', async () => {
  class InterruptedStore extends MemoryStore {
    override change<T>(id: string, update: (current: Mission | undefined) => { value: T; mission?: Mission }) {
      return super.change(id, current => {
        const result = update(current)
        // Simulate process death at the third step checkpoint: finish never runs.
        if (result.mission?.steps.third?.error) throw new Error('Simulated process death')
        return result
      })
    }
  }
  const store = new InterruptedStore()
  const engine = new Engine(store, model(async (_, step) => {
    if (step.id === 'third') {
      await new Promise(resolve => setTimeout(resolve, 200))
      throw new Error('Third process lost')
    }
    return 'Resultado ' + step.id
  }))
  const { id } = await engine.create('checkpoint-crash', { goal: 'Tres trabajos paralelos' })
  await engine.work(id) // plan
  await assert.rejects(engine.work(id), /Simulated process death/)
  const saved = (await store.read(id))!
  for (const id of ['first', 'second']) {
    assert.equal(saved.steps[id].state, 'done')
    assert.equal(saved.steps[id].output, 'Resultado ' + id)
    assert.equal(saved.events.filter(event => event.type === 'step.completed' && event.detail === id).length, 1)
  }
  assert.equal(saved.steps.third.state, 'queued')
  assert.ok(saved.lease, 'the uncompleted work did not call finish')
})

test('un checkpoint de un lease perdido no resucita una misión cancelada', async () => {
  const store = new MemoryStore()
  let begin!: () => void
  let finish!: (value: string) => void
  const started = new Promise<void>(resolve => { begin = resolve })
  const output = new Promise<string>(resolve => { finish = resolve })
  const engine = new Engine(store, model(async () => { begin(); return output }, ['only']))
  const { id } = await engine.create('checkpoint-cancel', { goal: 'Trabajo cancelado' })
  await engine.work(id)
  const work = engine.work(id)
  await started
  await engine.cancel(id)
  finish('Late output')
  await work
  const saved = (await store.read(id))!
  assert.equal(saved.state, 'cancelled')
  assert.equal(saved.steps.only.state, 'queued')
  assert.equal(saved.events.at(-1)?.type, 'mission.cancelled')
})

test('checkpoints y finish conservan eventos consecutivos sin duplicados', async () => {
  const store = new MemoryStore()
  const engine = new Engine(store, model(async (_, step) => 'Resultado ' + step.id))
  const { id } = await engine.create('checkpoint-events', { goal: 'Tres entregas' })
  await engine.work(id)
  await engine.work(id)
  await engine.work(id)
  const saved = (await store.read(id))!
  assert.equal(saved.state, 'completed')
  assert.deepEqual(saved.events.map(event => event.id), saved.events.map((_, i) => i + 1))
  assert.equal(saved.events.filter(event => event.type === 'step.completed').length, 3)
})
