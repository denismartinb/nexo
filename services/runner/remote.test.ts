import assert from 'node:assert/strict'
import { createServer, type RequestListener } from 'node:http'
import test, { type TestContext } from 'node:test'
import { HttpRunnerStore, RunnerHttp, RunnerHttpError } from './remote.ts'

async function fixture(t: TestContext, handle: RequestListener) {
  const server = createServer(handle)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert(address && typeof address !== 'string')
  return new HttpRunnerStore(new RunnerHttp(new URL('http://127.0.0.1:' + address.port),
    { userId: 'synthetic', missionId: 'a'.repeat(64), seq: 1 }, 'b'.repeat(64)))
}

test('renueva un SSE cerrado y recupera mensajes y control sin conexiones duplicadas', { timeout: 5000 }, async t => {
  let calls = 0, active = 0, maximum = 0
  const store = await fixture(t, (_req, res) => {
    calls++; maximum = Math.max(maximum, ++active)
    res.on('close', () => { active-- })
    res.setHeader('Content-Type', 'text/event-stream')
    res.write('event: messages\ndata: ' + JSON.stringify([{ id: calls === 1 ? 'first' : 'correction', text: 'hola', createdAt: 1 }]) + '\n\n')
    res.end('event: mission\ndata: ' + JSON.stringify({ state: calls === 1 ? 'running' : 'paused', control: calls === 1 ? undefined : 'pause' }) + '\n\n')
  })
  const messages = new Set<string>()
  const errors: Error[] = []
  const stopped = Promise.withResolvers<void>()
  const offMessages = store.watchMessages(rows => rows.forEach(row => messages.add(row.id)), e => errors.push(e))
  const offMission = store.watchMission(row => { if (row.state === 'paused') stopped.resolve() }, e => stopped.reject(e))
  t.after(() => { offMessages(); offMission() })
  await stopped.promise
  assert.equal(calls, 2)
  assert.equal(maximum, 1)
  assert.deepEqual([...messages], ['first', 'correction'])
  assert.deepEqual(errors, [])
})

test('reintenta un fallo transitorio pero no una identidad rechazada', { timeout: 5000 }, async t => {
  let calls = 0
  const store = await fixture(t, (_req, res) => {
    if (++calls === 1) { res.writeHead(503).end(); return }
    res.writeHead(403).end()
  })
  const failed = Promise.withResolvers<Error>()
  const off = store.watchMission(() => failed.reject(new Error('No debe recibir estado')), failed.resolve)
  t.after(off)
  const error = await failed.promise
  assert(error instanceof RunnerHttpError)
  assert.equal(error.status, 403)
  assert.equal(calls, 2)
})

test('recupera un corte abrupto del stream y recibe el control actualizado', { timeout: 5000 }, async t => {
  let calls = 0
  const store = await fixture(t, (_req, res) => {
    res.setHeader('Content-Type', 'text/event-stream')
    if (++calls === 1) {
      res.write('event: mission\ndata: {"state":"running"}\n\n', () => res.destroy())
    } else res.end('event: mission\ndata: {"state":"cancelled","control":"cancel"}\n\n')
  })
  const cancelled = Promise.withResolvers<void>()
  const off = store.watchMission(row => { if (row.state === 'cancelled') cancelled.resolve() }, cancelled.reject)
  t.after(off)
  await cancelled.promise
  assert.equal(calls, 2)
})

test('desuscribirse cancela el backoff y una suscripción posterior puede abrir el canal', { timeout: 5000 }, async t => {
  let calls = 0
  const first = Promise.withResolvers<void>()
  const store = await fixture(t, (_req, res) => {
    calls++
    res.setHeader('Content-Type', 'text/event-stream')
    if (calls === 1) { res.end('event: mission\ndata: {"state":"running"}\n\n'); first.resolve(); return }
    res.end('event: mission\ndata: {"state":"completed"}\n\n')
  })
  const errors: Error[] = []
  const off = store.watchMission(() => {}, e => errors.push(e))
  await first.promise
  off()
  const completed = Promise.withResolvers<void>()
  const stop = store.watchMission(row => { if (row.state === 'completed') completed.resolve() }, completed.reject)
  t.after(stop)
  await completed.promise
  assert.equal(calls, 2)
  assert.deepEqual(errors, [])
})
