import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { clearOfflineData, queueMessage, queuedMessages, readMissionSnapshot, removeQueued, saveMissionSnapshot } from './brisa/offline-store.ts'
import type { Mission } from './mission-types.ts'
Object.assign(globalThis, { window: new EventTarget() })
const message = (clientId: string) => ({ clientId, path: 'missions', at: 1, body: { goal: clientId } })
test('outbox: conserva envíos concurrentes, deduplica clientId y separa identidades', async () => {
  await clearOfflineData('alice'); await clearOfflineData('bob')
  await Promise.all([queueMessage('alice', message('a')), queueMessage('alice', message('b')), queueMessage('bob', message('c'))])
  await queueMessage('alice', message('a'))
  assert.deepEqual((await queuedMessages('alice')).map(item => item.clientId).sort(), ['a', 'b'])
  await removeQueued('alice', 'a')
  assert.deepEqual((await queuedMessages('alice')).map(item => item.clientId), ['b'])
  assert.deepEqual((await queuedMessages('bob')).map(item => item.clientId), ['c'])
  await clearOfflineData('alice')
  assert.deepEqual(await queuedMessages('alice'), [])
  assert.equal((await queuedMessages('bob')).length, 1)
})
test('outbox llena rechaza el envío nuevo sin perder ninguno pendiente', async () => {
  await clearOfflineData('full')
  for (let i = 0; i < 100; i++) await queueMessage('full', message(String(i)))
  await assert.rejects(queueMessage('full', message('overflow')), /cola está llena/)
  assert.equal((await queuedMessages('full')).length, 100)
  assert.equal((await queuedMessages('full'))[0].clientId, '0')
  await clearOfflineData('full')
})
test('snapshot: última conversación limitada, caducidad y borrado por identidad', async t => {
  const mission = { id: 'm', chat: Array.from({ length: 30 }, (_, i) => ({ id: String(i) })), events: [{ id: 'internal' }] } as unknown as Mission
  await saveMissionSnapshot('snapshot', [mission])
  const saved = await readMissionSnapshot('snapshot')
  assert.equal(saved[0].chat.length, 20); assert.deepEqual(saved[0].events, [])
  assert.deepEqual(await readMissionSnapshot('other'), [])
  t.mock.method(Date, 'now', () => new Date().getTime() + 8 * 86400000)
  assert.deepEqual(await readMissionSnapshot('snapshot'), [])
  t.mock.restoreAll()
  await clearOfflineData('snapshot')
  assert.deepEqual(await readMissionSnapshot('snapshot'), [])
})
