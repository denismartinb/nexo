import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import express from 'express'
import { Engine } from './engine.ts'
import { MemoryStore, FirestoreStore } from './store.ts'
import { ScriptedModel } from './scripted-model.ts'
import { Threads } from './conversation.ts'
import { Automations, MemoryAutomations, type TriggerJob } from './automations.ts'
import { asUser, requireUserId } from './user-context.ts'
import { Owner, ownerMiddleware } from './owner.ts'
import { backfillUser, legacyOwnerMigration } from './user-backfill.ts'

const alice = { uid: 'google:alice', email: 'alice@example.org' }
const bob = { uid: 'google:bob', email: 'bob@example.org' }

test('borrar una misión la retira de inmediato y espera la última escritura antes de purgar artefactos', async () => {
  const store = new MemoryStore()
  const model = new ScriptedModel()
  const engine = new Engine(store, model)
  const key = 'delete-this-mission'
  const mission = await asUser(alice, () => engine.create(key, { goal: 'Privada' }))
  await assert.rejects(asUser(bob, () => engine.erase(mission.id)), { status: 404 })
  assert.ok(await store.read(mission.id))
  const write = Promise.withResolvers<string>()
  const started = Promise.withResolvers<AbortSignal | undefined>()
  model.reply = async (_goal, _question, _context, call) => {
    started.resolve(call?.signal)
    return write.promise
  }
  const writer = assert.rejects(asUser(alice, () => engine.chat(mission.id, '¿Sigues ahí?')), { name: 'AbortError' })
  const signal = await started.promise
  await asUser(alice, () => engine.erase(mission.id))
  assert.equal(signal?.aborted, true)
  assert.equal(await store.read(mission.id), undefined)
  assert.deepEqual(await store.active(), [])
  assert.deepEqual(await store.due(Date.now()), [])
  await assert.rejects(asUser(alice, () => engine.create(key, { goal: 'Privada' })), { status: 404 })
  let purged = false
  const purge = store.purge(mission.id, async () => { purged = true })
  assert.equal(purged, false)
  write.resolve('Respuesta tardía')
  await writer
  await purge
  assert.equal(purged, true)
  assert.deepEqual(await store.pendingPurges(), [])
})

test('dos sesiones HTTP no comparten datos ni claves; toda /v1 exige la aserción, también en mayúsculas', async () => {
  assert.throws(() => requireUserId(), { status: 401 })
  const store = new MemoryStore()
  const engine = new Engine(store, new ScriptedModel())
  const owner = new Owner('aud', async assertion => {
    const user = assertion === 'alice' ? alice : assertion === 'bob' ? bob : undefined
    if (!user) throw Error('Invalid assertion')
    return { sub: user.uid, email: user.email }
  }, [alice.email, bob.email])
  const app = express()
  app.use(ownerMiddleware(owner, { local: false }))
  app.use(express.json())
  app.post('/v1/missions', async (_req, res) => res.json(await engine.create('same-idempotency-key', { goal: 'Informe' })))
  app.get('/v1/missions', async (_req, res) => res.json(await store.list()))
  app.get('/v1/missions/:id', async (req, res) => {
    const mission = await store.read(req.params.id)
    res.status(mission ? 200 : 404).json(mission ?? {})
  })
  app.post('/v1/missions/:id/cancel', async (req, res) => res.json(await engine.cancel(req.params.id)))
  app.get('/v1/health', (_req, res) => res.json({ ready: true }))
  app.use((error: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => res.status(error.status ?? 500).json({ error: error.message }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const call = (path: string, user?: string, method = 'GET') => fetch(origin + path, { method, headers: {
    ...(user ? { 'X-Goog-IAP-JWT-Assertion': user } : {}), 'X-User-Id': alice.uid,
  } })
  try {
    for (const path of ['/v1/health', '/v1/missions', '/V1/missions']) assert.equal((await call(path)).status, 403)
    assert.equal((await call('/v1/missions', 'forged')).status, 403)
    const [a, b] = await Promise.all([call('/v1/missions', 'alice', 'POST').then(r => r.json()), call('/v1/missions', 'bob', 'POST').then(r => r.json())])
    assert.notEqual(a.id, b.id)
    assert.equal(a.userId, alice.uid)
    assert.equal(b.userId, bob.uid)
    assert.deepEqual((await (await call('/v1/missions', 'alice')).json()).map((m: any) => m.id), [a.id])
    assert.deepEqual((await (await call('/v1/missions', 'bob')).json()).map((m: any) => m.id), [b.id])
    assert.deepEqual((await asUser(alice, () => store.active())).map(m => m.id), [a.id])
    assert.deepEqual((await asUser(bob, () => store.active())).map(m => m.id), [b.id])
    assert.equal((await call('/v1/missions/' + a.id, 'bob')).status, 404)
    assert.equal((await call('/v1/missions/' + a.id + '/cancel', 'bob', 'POST')).status, 404)
    assert.equal((await (await call('/v1/missions/' + a.id, 'alice')).json()).state, 'queued')
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
})

test('los hilos impiden leer, reemplazar o terminar turnos y artefactos ajenos', async () => {
  const threads = new Threads('unused', true)
  const turn = await asUser(alice, () => threads.begin('thread-a', 'gemini', 'Solo Alice'))
  await asUser(bob, async () => {
    assert.equal(await threads.read('thread-a'), undefined)
    assert.equal(await threads.readArtifact('thread-a', 1), undefined)
    await assert.rejects(threads.begin('thread-a', 'gemini', 'Sobrescribir'), { status: 404 })
    await assert.rejects(threads.finish('thread-a', turn.token, { role: 'assistant', text: 'Forjado' }), { status: 404 })
    await threads.begin('thread-b', 'gemini', 'Solo Bob')
    assert.deepEqual((await threads.list()).map(t => t.id), ['thread-b'])
  })
  await asUser(alice, async () => {
    await threads.finish('thread-a', turn.token, { role: 'assistant', text: 'Privado' })
    assert.deepEqual((await threads.list()).map(t => t.id), ['thread-a'])
  })
})

test('las rutinas transmiten el titular a misiones y ejecuciones; otro usuario no puede aprobar su correo', async () => {
  const store = new MemoryStore()
  const engine = new Engine(store, new ScriptedModel())
  let now = 0, sends = 0
  const queue: TriggerJob[] = []
  const automations = new Automations(new MemoryAutomations(), engine, {
    enqueue: async job => { queue.push(job) }, publish: async job => { queue.push(job) },
  }, { send: async () => { sends++; return 'sent' } }, undefined, () => now)
  const { rule: a } = await asUser(alice, () => automations.save({ title: 'Privado A', trigger: { kind: 'schedule', everyMinutes: 1 }, action: { kind: 'mission', goal: 'Informe A' } }))
  await asUser(bob, async () => {
    assert.deepEqual(await automations.list(), [])
    await assert.rejects(automations.enable(a.id, false), { status: 404 })
    await assert.rejects(automations.remove(a.id), { status: 404 })
  })
  await asUser(alice, () => automations.save({ title: 'Correo A', trigger: { kind: 'schedule', everyMinutes: 1 }, action: { kind: 'notice', text: 'Borrador', email: 'approved@example.org' } }))
  now = 60_000
  await automations.sweep()
  for (const job of queue) await automations.process(job)
  await asUser(bob, async () => {
    assert.deepEqual(await store.list(), [])
    assert.deepEqual(await automations.history(), [])
    assert.deepEqual(await automations.pendingEmail(), [])
  })
  const pending = await asUser(alice, () => automations.pendingEmail())
  assert.equal(pending[0].userId, alice.uid)
  assert.equal((await asUser(alice, () => store.list()))[0].userId, alice.uid)
  await assert.rejects(asUser(bob, () => automations.resolveEmail(pending[0].id, 'approve')), { status: 404 })
  assert.equal(sends, 0)
  await asUser(alice, () => automations.resolveEmail(pending[0].id, 'approve'))
  assert.equal(sends, 1)
})

test('Firestore aplica el filtro de usuario antes del orden y del límite', async () => {
  const calls: unknown[] = []
  const query: any = { where: (...args: unknown[]) => { calls.push(args); return query },
    orderBy: (...args: unknown[]) => { calls.push(args); return query }, limit: (n: number) => { calls.push(n); return query }, get: async () => ({ docs: [] }) }
  const store = new FirestoreStore('unused', { collection: () => query } as any)
  await asUser(alice, () => store.list())
  assert.deepEqual(calls, [['userId', '==', alice.uid], ['createdAt', 'desc'], 30])
})

test('el backfill es idempotente, no reasigna documentos y rechaza el prefijo compartido', async () => {
  const data = new Map<string, Record<string, any>>([
    ['agente_nexo_missions_v1', { old: { goal: 'Legacy' }, assigned: { userId: alice.uid } }],
  ])
  const db: any = {
    collection: (name: string) => {
      const docs = data.get(name) ?? {}; data.set(name, docs)
      const query: any = { orderBy: () => query, limit: () => query, get: async () => ({
        size: Object.keys(docs).length,
        docs: Object.keys(docs).map(id => ({ id, ref: { name, id }, data: () => docs[id] })),
      }) }
      return query
    },
    runTransaction: async (work: any) => work({
      get: async ({ name, id }: any) => ({ exists: true, data: () => data.get(name)![id] }),
      update: ({ name, id }: any, fields: any) => Object.assign(data.get(name)![id], fields),
    }),
  }
  const env = { NEXO_COLLECTION_PREFIX: 'agente_' }
  assert.equal((await backfillUser(db, bob.uid, false, env)).missions, 1)
  assert.equal(data.get('agente_nexo_missions_v1')!.old.userId, undefined)
  assert.equal((await backfillUser(db, bob.uid, true, env)).missions, 1)
  assert.equal((await backfillUser(db, bob.uid, true, env)).missions, 0)
  assert.equal(data.get('agente_nexo_missions_v1')!.assigned.userId, alice.uid)
  await assert.rejects(backfillUser(db, bob.uid, true, {}), /prefijo agente_/)
  const migrate = legacyOwnerMigration({ collection: () => { throw Error('Must not access Firestore') } } as any, alice.email, env)
  await migrate(bob)
})
