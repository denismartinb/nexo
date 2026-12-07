import assert from 'node:assert/strict'
import { test } from './test-fixture.ts'
import { eachConcurrent } from './concurrency.ts'
import { Engine } from './engine.ts'
import { MemoryStore, FirestoreStore } from './store.ts'
import type { Firestore } from '@google-cloud/firestore'
import type { Model } from './model.ts'

test('un tick avanza diez misiones con concurrencia máxima cuatro', async () => {
  const store = new MemoryStore()
  let active = 0, peak = 0, planned = 0
  const model: Model = {
    plan: async () => {
      active++; peak = Math.max(peak, active)
      await new Promise(resolve => setTimeout(resolve, 5))
      active--; planned++
      return [{ id: 'only', title: 'Preparar', instruction: 'Preparar', tool: 'draft', dependsOn: [], risks: [] }]
    }, run: async () => 'Resultado', expand: async () => { throw new Error('Not used') },
    reply: async () => 'Respuesta', verify: async () => ({ ok: true, reason: 'Verificado' }),
  }
  const engine = new Engine(store, model, () => 1000)
  for (let i = 0; i < 10; i++) await engine.create('due-' + i, { goal: 'Preparar informe' })
  await engine.tick()
  assert.equal(planned, 10)
  assert.equal(peak, 4)
  assert.ok((await store.list()).every(mission => mission.plan.length === 1))
})

test('la consulta de memoria limita a veinte y prioriza el vencimiento más antiguo', async () => {
  const store = new MemoryStore()
  const ids: string[] = []
  // Create in reverse due order so insertion order cannot accidentally pass.
  for (let i = 25; i >= 0; i--) {
    const id = 'm-' + i
    await store.change(id, () => ({ value: undefined, mission: {
      id, userId: 'test-user', goal: 'Informe', state: 'queued', requestHash: id, createdAt: 0,
      nextRunAt: i, attempts: 0, plan: [], steps: {}, decisions: [], chat: [], events: [],
    } }))
    ids.unshift(id)
  }
  assert.deepEqual(await store.due(30), ids.slice(0, 20))
  assert.deepEqual(await store.due(-1), [])
})

test('Firestore consulta estados activos, orden de vencimiento y lote de veinte', async () => {
  const calls: unknown[][] = []
  const query = {
    where: (...args: unknown[]) => { calls.push(['where', ...args]); return query },
    orderBy: (...args: unknown[]) => { calls.push(['orderBy', ...args]); return query },
    limit: (...args: unknown[]) => { calls.push(['limit', ...args]); return query },
    get: async () => ({ docs: [{ id: 'one' }] }),
  }
  const store = new FirestoreStore('test', { collection: () => query } as unknown as Firestore)
  assert.deepEqual(await store.due(99), ['one'])
  assert.deepEqual(calls, [
    ['where', 'state', 'in', ['queued', 'running', 'waiting']], ['where', 'nextRunAt', '>=', 0],
    ['where', 'nextRunAt', '<=', 99], ['orderBy', 'nextRunAt'], ['limit', 20],
  ])
})

test('el limitador también espera al último trabajo sin exceder el máximo', async () => {
  let active = 0, peak = 0, finished = 0
  await eachConcurrent(Array.from({ length: 11 }, (_, i) => i), 4, async () => {
    active++; peak = Math.max(peak, active)
    await new Promise(resolve => setTimeout(resolve, 1))
    active--; finished++
  })
  assert.equal(peak, 4)
  assert.equal(finished, 11)
  await assert.rejects(eachConcurrent([], 0, async () => {}), RangeError)
})
