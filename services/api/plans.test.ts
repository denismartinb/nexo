import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Automations, MemoryAutomations } from './automations.ts'
import { loadConfig } from './config.ts'
import { Engine } from './engine.ts'
import { plans } from './plans.ts'
import { ScriptedModel } from './scripted-model.ts'
import { StorageQuota } from './storage-quota.ts'
import { MemoryStore } from './store.ts'
import { UsageStore } from './usage.ts'
import { asUser } from './user-context.ts'

const alice = { uid: 'identity:alice', email: 'alice@example.org' }
const bob = { uid: 'identity:bob', email: 'bob@example.org' }
const config = loadConfig({ NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_AUTH_MODE: 'local',
  NEXO_OPUS_INPUT_MICROS_PER_TOKEN: '5', NEXO_OPUS_OUTPUT_MICROS_PER_TOKEN: '25' })

test('el cuarto encargo simultáneo se rechaza sin afectar idempotencia ni al otro usuario', async () => {
  const engine = new Engine(new MemoryStore(), new ScriptedModel())
  const attempts = await asUser(alice, () => Promise.allSettled(Array.from({ length: 4 }, (_, i) => engine.create('key-' + i, { goal: 'Pedido' }))))
  assert.deepEqual(attempts.map(item => item.status), ['fulfilled', 'fulfilled', 'fulfilled', 'rejected'])
  assert.equal((attempts[3] as PromiseRejectedResult).reason.status, 429)
  const byAlice = await asUser(alice, () => engine.create('key-0', { goal: 'Pedido' }))
  assert.notEqual((await asUser(bob, () => engine.create('key-0', { goal: 'Pedido' }))).id, byAlice.id)
  await asUser(alice, async () => {
    await engine.cancel(byAlice.id)
    assert.equal((await engine.create('key-3', { goal: 'Pedido' })).state, 'queued')
  })
})

test('el límite de rutinas y el de almacenamiento son independientes por cuenta', async () => {
  const engine = new Engine(new MemoryStore(), new ScriptedModel())
  const routines = new Automations(new MemoryAutomations(), engine, { enqueue: async () => {}, publish: async () => {} },
    { send: async () => 'dry-run' })
  const rule = { title: 'Rutina', trigger: { kind: 'webhook' as const }, action: { kind: 'mission' as const, goal: 'Informe' } }
  await asUser(alice, async () => {
    await Promise.all(Array.from({ length: plans.free.routines }, () => routines.save(rule)))
    await assert.rejects(routines.save(rule), { status: 429 })
  })
  assert.equal((await asUser(bob, () => routines.save(rule))).rule.userId, bob.uid)
  const storage = new StorageQuota(config)
  await storage.reserve(alice.uid, 'outputs/a', plans.free.storageBytes)
  await storage.reserve(alice.uid, 'outputs/a', plans.free.storageBytes)
  await assert.rejects(storage.reserve(alice.uid, 'outputs/b', 1), { status: 429 })
  await storage.reserve(bob.uid, 'outputs/b', 1)
})

test('las reservas concurrentes tienen tope y el uso se liquida por misión y rutina', async () => {
  let now = Date.UTC(2026, 11, 6)
  const usage = new UsageStore(config, () => now)
  const close = await usage.begin({ userId: alice.uid, id: 'm1', routineId: 'r1' }, 1, 799_999)
  await assert.rejects(usage.begin({ userId: alice.uid, id: 'm2' }, 1, 1), { status: 429 })
  await close({ input_tokens: 20, output_tokens: 4 }, true)
  await close({ input_tokens: 20, output_tokens: 4 }, true)
  const report = await usage.month(alice.uid)
  assert.equal(report.micros, 200)
  assert.deepEqual(report.missions, [{ id: 'm1', micros: 200 }])
  assert.deepEqual(report.routines, [{ id: 'r1', micros: 200 }])
  assert.equal((await usage.month(bob.uid)).micros, 0)
  now = Date.UTC(2027, 0, 1)
  assert.equal((await usage.month(alice.uid)).micros, 0)
})
