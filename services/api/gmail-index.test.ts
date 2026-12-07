import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import express from 'express'
import { GoogleAuth } from 'google-auth-library'
import { loadConfig } from './config.ts'
import { GmailIndex, type GmailIndexStore, vertexGmailTriage } from './connectors/gmail-index.ts'
import { allowedEntrypoint } from './entrypoint.ts'
import { Problem } from './mission.ts'
import { AnthropicVertex } from './model.ts'
import { registerGmailIndex } from './routes/gmail-index.ts'
import { asUser } from './user-context.ts'

const day = 86_400_000
const now = { at: Date.UTC(2026, 0, 17) }
const mailbox = 'test@example.org'
const topic = 'projects/test/topics/gmail'

function fixture(triage: ReturnType<typeof vertexGmailTriage> = async rows => rows.map(() => 'plazo')) {
  const clock = { ...now }
  let state: Awaited<ReturnType<GmailIndexStore['read']>>
  const store: GmailIndexStore = {
    async read() { return structuredClone(state) },
    async change(update) {
      const next = update(structuredClone(state))
      if (next.state !== undefined) state = next.state ?? undefined
      return next.result
    },
  }
  let linked = true
  let connectedAt = now.at
  const calls: string[] = []
  let handle = (url: URL): Response | Promise<Response> => {
    if (url.pathname.endsWith('/messages')) return Response.json({ messages: [{ id: 'first' }, { id: 'first' }] })
    if (url.pathname.endsWith('/history')) return Response.json({ historyId: '102' })
    return mail(url.pathname.split('/').at(-1)!)
  }
  const mail = (id: string, labelIds = ['INBOX', 'UNREAD']) => Response.json({
    id, threadId: 'thread', internalDate: String(clock.at), labelIds,
    payload: { headers: [{ name: 'Subject', value: 'Plazo de hoy' }] }, snippet: 'La inscripción cierra esta tarde.',
  })
  const index = new GmailIndex({ topic, store, connection: async () => linked ? { connectedAt, accountEmail: mailbox } : undefined,
    accessToken: async () => 'synthetic', now: () => clock.at, triage, fetch: async (input, init) => {
      const url = new URL(String(input))
      const method = init?.method ?? 'GET'
      calls.push(method + ' ' + url.pathname + url.search)
      if (url.pathname.endsWith('/watch')) {
        assert.equal(method, 'POST')
        assert.deepEqual(JSON.parse(String(init?.body)), { topicName: topic })
        return Response.json({ historyId: clock.at === now.at ? '100' : '900', expiration: String(clock.at + 7 * day) })
      }
      assert.equal(method, 'GET')
      if (url.pathname.endsWith('/profile')) return Response.json({ emailAddress: mailbox })
      return handle(url)
    } })
  return { index, store, calls, clock, mail, onFetch: (next: typeof handle) => { handle = next },
    disconnect: () => { linked = false }, reconnect: () => { linked = true; connectedAt++ } }
}

test('Gmail registra watch antes del backfill, deduplica y aplica bajas y etiquetas tras paginar', async () => {
  const f = fixture()
  assert.equal((await f.index.read()).state, 'not_ready')
  await f.index.sync()
  assert.match(f.calls[1], /^POST .*\/watch$/)
  assert.match(f.calls[2], /^GET .*\/messages\?q=in%3Ainbox\+after%3A.*&maxResults=40$/)
  assert.equal(f.calls.filter(call => call.includes('/messages/first')).length, 1)
  assert.equal((await f.store.read())?.snapshot?.cursor, '100')
  assert.equal((await f.index.read()).entries?.length, 1)
  f.onFetch(url => {
    if (url.pathname.endsWith('/history')) {
      assert.equal(url.searchParams.get('startHistoryId'), '100')
      if (!url.searchParams.has('pageToken')) return Response.json({ historyId: '115', nextPageToken: 'second',
        history: [{ messagesDeleted: [{ message: { id: 'first' } }], labelsAdded: [{ message: { id: 'next' } }] }] })
      return Response.json({ historyId: '120', history: [{ messagesAdded: [{ message: { id: 'next' } }] }] })
    }
    if (url.pathname.endsWith('/first')) return new Response(null, { status: 404 })
    return f.mail('next')
  })
  await f.index.sync()
  assert.equal((await f.store.read())?.snapshot?.cursor, '120')
  assert.equal(f.calls.filter(call => call.includes('/messages/next')).length, 1)
  assert.deepEqual((await f.index.read()).entries?.map(item => item.id), ['next'])
})

test('Gmail no salta cambios al renovar; reconstruye un cursor vencido y no entrega índices de otra conexión', async () => {
  const f = fixture()
  await f.index.sync()
  f.clock.at += 6 * day
  f.onFetch(url => {
    assert.equal(url.searchParams.get('startHistoryId'), '100')
    return Response.json({ historyId: '150' })
  })
  await f.index.sync()
  assert.equal(f.calls.filter(call => call.startsWith('POST ')).length, 2)
  assert.equal((await f.store.read())?.snapshot?.cursor, '150')
  f.onFetch(url => url.pathname.endsWith('/history') ? new Response(null, { status: 404 })
    : url.pathname.endsWith('/messages') ? Response.json({ messages: [{ id: 'recent' }] }) : f.mail('recent'))
  await f.index.sync()
  assert.equal((await f.store.read())?.snapshot?.cursor, '900')
  assert.deepEqual((await f.index.read()).entries?.map(item => item.id), ['recent'])
  f.reconnect()
  assert.equal((await f.index.read()).state, 'not_ready')
  f.disconnect()
  await f.index.sync()
  assert.equal(await f.store.read(), undefined)
})

test('Gmail solo avanza el cursor tras completar el triaje y un solo worker obtiene el lease', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let fail = false
  const f = fixture(async rows => {
    if (fail) { entered.resolve(); await release.promise; throw new Error('contenido que no se debe propagar') }
    return rows.map(() => 'plazo')
  })
  await f.index.sync()
  fail = true
  f.onFetch(url => url.pathname.endsWith('/history')
    ? Response.json({ historyId: '200', history: [{ messagesAdded: [{ message: { id: 'next' } }] }] }) : f.mail('next'))
  const sync = f.index.sync()
  await entered.promise
  await assert.rejects(f.index.sync(), { status: 503 })
  release.resolve()
  await assert.rejects(sync, { message: 'No se pudo actualizar el índice de Gmail.' })
  assert.equal((await f.store.read())?.snapshot?.cursor, '100')
  assert.equal((await f.store.read())?.lease, undefined)
})

test('rutas Gmail: flag apagado, identidad por invocador, señal sin correo en la tarea y consulta por titular', async t => {
  assert.equal(loadConfig({ NEXO_STORE: 'memory', NEXO_AUTH_MODE: 'local' }).env.NEXO_GMAIL_INDEX_ENABLED, '0')
  assert.equal(allowedEntrypoint('web', '/internal/gmail-index/sync'), false)
  assert.equal(allowedEntrypoint('callbacks', '/internal/gmail-index/sync'), true)
  assert.equal(allowedEntrypoint('callbacks', '/v1/connections/gmail/important-index', 'GET'), false)
  const app = express()
  app.use((req, _res, next) => asUser({ uid: req.get('X-Test-Owner') ?? 'other', email: '' }, next))
  const tasks: string[] = []
  let workers = 0
  registerGmailIndex(app, undefined)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  assert.equal((await fetch(base + '/v1/connections/gmail/important-index')).status, 404)
  registerGmailIndex(app, {
    subscription: 'projects/test/subscriptions/gmail',
    index: { matches: async email => email === mailbox, sync: async () => { workers++ } },
    async query(uid) { if (uid !== 'pilot') throw new Problem(404, 'No disponible'); return { state: 'not_ready', hint: 'Consulta Gmail por API.' } },
    async authenticate(kind, header) { if (header !== 'Bearer ' + kind) throw new Problem(403, 'No autorizado') },
    async enqueue(key) { tasks.push(key) },
  })
  app.use((error: Problem, _req: unknown, res: express.Response, _next: express.NextFunction) => res.sendStatus(error.status))
  const request = (route: string, identity: string, body?: object) => fetch(base + '/internal/gmail-index/' + route, {
    method: 'POST', headers: { Authorization: 'Bearer ' + identity, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const push = (emailAddress: string) => ({ subscription: 'projects/test/subscriptions/gmail', message: { messageId: 'event-1',
    data: Buffer.from(JSON.stringify({ emailAddress, historyId: 120 })).toString('base64') } })
  assert.equal((await request('push', 'task', push(mailbox))).status, 403)
  assert.equal((await request('push', 'push', push('other@example.org'))).status, 204)
  assert.deepEqual(tasks, [])
  assert.equal((await request('push', 'push', push(mailbox))).status, 204)
  assert.deepEqual(tasks, ['push:event-1'])
  assert.equal((await request('tick', 'scheduler')).status, 204)
  assert.match(tasks[1], /^tick:/)
  assert.equal((await request('sync', 'task')).status, 204)
  assert.equal(workers, 1)
  assert.equal((await fetch(base + '/v1/connections/gmail/important-index')).status, 404)
  assert.equal((await fetch(base + '/v1/connections/gmail/important-index', { headers: { 'X-Test-Owner': 'pilot' } })).status, 200)
})

test('Gmail indexa un correo sintético con Opus 5.5 global en Vertex', {
  skip: process.env.NEXO_RUN_VERTEX_GMAIL_INDEX !== '1' || !process.env.GCP_DEV19_SA_KEY, timeout: 150_000,
}, async () => {
  const auth = new GoogleAuth({ credentials: JSON.parse(process.env.GCP_DEV19_SA_KEY!), scopes: 'https://www.googleapis.com/auth/cloud-platform' })
  const model = new AnthropicVertex({ project: 'mov-dev19', model: 'claude-opus-5-5', location: 'global', auth })
  const f = fixture(vertexGmailTriage(model))
  await f.index.sync()
  assert.equal((await f.index.read()).entries?.[0].reason, 'plazo')
  assert.ok(!JSON.stringify(await f.store.read()).includes('La inscripción'))
})
