import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import type { Firestore } from '@google-cloud/firestore'
import { F2AccountData } from './account-f2-data.ts'

const uid = 'identity:ana'
const other = 'identity:luis'
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const user = 'agente_nexo_users_v1/' + digest(uid)
const profile = 'agente_nexo_notification_profiles_v1/' + digest(uid)
const connection = 'agente_nexo_user_connections_v1/' + digest(uid + ':gmail')
const outbox = 'agente_nexo_notification_outbox_v1/mission'
const otherUser = 'agente_nexo_users_v1/' + digest(other)

function fixture() {
  const rows = new Map<string, Record<string, unknown>>([
    [user, { name: 'Ana', review: { enabled: true, nextAt: null, clientSecret: 'NEVER' } }],
    [user + '/memory/m1', { id: 'm1', text: 'Prefiero informes breves', embedding: [0.1] }],
    [user + '/suggestions/s1', { id: 's1', topic: 'mail', choice: 'dismiss' }],
    [profile, { preferences: { attention: true }, subscriptions: { browser: { endpoint: 'NEVER', keys: { auth: 'NEVER' } } } }],
    [outbox, { uid, alerts: [{ id: 'a1', kind: 'attention', decision: { id: 'd1', version: 1, token: 'NEVER' }, claim: 'NEVER' }] }],
    [connection, { userId: uid, provider: 'gmail', status: 'connected', scopes: ['mail.read'], secretRef: 'NEVER', accessToken: 'NEVER' }],
    [otherUser + '/memory/m2', { text: 'Ajeno' }],
    ['agente_nexo_notification_profiles_v1/' + digest(other), { preferences: { failed: true } }],
    [outbox + '-other', { uid: other, alerts: [{ id: 'other' }] }],
    [connection + '-other', { userId: other, provider: 'slack', status: 'connected', scopes: [] }],
  ])
  const snapshot = (path: string) => ({
    id: path.split('/').at(-1), data: () => rows.get(path), get: (key: string) => rows.get(path)?.[key], ref: doc(path),
  })
  const doc = (path: string) => ({
    path, get: async () => snapshot(path), collection: (name: string) => collection(path + '/' + name),
    delete: async () => { rows.delete(path) },
  })
  const collection = (path: string) => {
    const select = (field?: string, value?: string) => {
      const docs = [...rows].filter(([id, row]) => id.startsWith(path + '/') && !id.slice(path.length + 1).includes('/') &&
        (!field || row[field] === value)).map(([id]) => snapshot(id))
      return { docs, empty: docs.length === 0 }
    }
    return { doc: (id: string) => doc(path + '/' + id), get: async () => select(),
      where: (field: string, op: string, value: string) => {
        assert.equal(op, '==')
        return { get: async () => select(field, value) }
      } }
  }
  return { rows, db: { collection, async recursiveDelete(ref: { path: string }) {
    for (const key of rows.keys()) if (key === ref.path || key.startsWith(ref.path + '/')) rows.delete(key)
  } } as unknown as Firestore }
}

test('exporta los datos F2 del UID exacto sin claves push, referencias ni tokens OAuth', async () => {
  const { db } = fixture()
  const out = await new F2AccountData(db, 'agente_', 'test', async () => assert.fail('El exportador no usa Secret Manager')).export(uid)
  assert.deepEqual(out.memoryProfile, { name: 'Ana' })
  assert.deepEqual(out.memories, [{ id: 'm1', text: 'Prefiero informes breves' }])
  assert.deepEqual(out.review, { settings: { enabled: true, nextAt: null }, suggestions: [{ id: 's1', topic: 'mail', choice: 'dismiss' }] })
  assert.deepEqual(out.notifications, { preferences: { attention: true },
    outbox: [{ missionId: 'mission', alerts: [{ id: 'a1', kind: 'attention', decision: { id: 'd1', version: 1 } }] }] })
  assert.deepEqual(out.connections, [{ provider: 'gmail', status: 'connected', scopes: ['mail.read'] }])
  assert.doesNotMatch(JSON.stringify(out), /NEVER|Ajeno/)
})

test('el borrado F2 conserva registros para reintentar ante un fallo de OAuth y no borra otro UID', async () => {
  const { db, rows } = fixture()
  const before = [...rows.keys()]
  const deleted: string[] = []
  let denied = true
  const data = new F2AccountData(db, 'agente_', 'test', async name => {
    if (denied) throw { response: { status: 403 } }
    deleted.push(name)
    if (!name.endsWith('-gmail')) throw { response: { status: 404 } }
  })
  await assert.rejects(data.erase(uid), { status: 503 })
  assert.deepEqual([...rows.keys()], before)
  denied = false
  await data.erase(uid)
  assert.deepEqual(deleted, ['gmail', 'google-calendar', 'google-drive', 'slack']
    .map(provider => 'projects/test/secrets/nexo-agente-conn-' + digest(uid).slice(0, 16) + '-' + provider))
  assert.deepEqual([...rows.keys()], before.slice(6))
  const firstPass = [...deleted]
  await data.erase(uid)
  assert.deepEqual(deleted, [...firstPass, ...firstPass])
})

test('el borrado F2 intenta los cuatro contenedores sin depender de OAuth ni de filas de conexión', async () => {
  const { db, rows } = fixture()
  rows.clear()
  const deleted: string[] = []
  await new F2AccountData(db, 'agente_', 'test', async name => {
    deleted.push(name)
    throw { response: { status: 404 } }
  }).erase(uid)
  assert.equal(deleted.length, 4)
})
