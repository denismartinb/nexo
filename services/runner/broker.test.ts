import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { GoogleAuth } from 'google-auth-library'
import { body, callbackAuthentication, startBroker } from './broker.ts'
import { RunnerHttp } from './remote.ts'

test('el Runner recupera la vista del navegador sin repetir una acción de resultado incierto', async t => {
  const launch = { userId: 'owner', missionId: 'mission', seq: 1 }
  const payloads: unknown[] = []
  const warn = t.mock.method(console, 'warn', () => {})
  t.mock.method(globalThis, 'fetch', async (_url: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(typeof init?.body, 'string')
    const envelope = JSON.parse(init!.body as string)
    assert.deepEqual(envelope.launch, launch)
    payloads.push(envelope.payload)
    if (payloads.length === 1) return new Response('detalle interno privado', { status: 503 })
    return Response.json({ phase: 'agent', revision: 8, tree: 'Vista recuperada' })
  })
  const http = new RunnerHttp(new URL('https://runner.example'), launch, 'a'.repeat(64))
  const action = { revision: 7, action: { kind: 'click', ref: 42 } }
  const frame = await http.browser(action, new AbortController().signal)
  assert.deepEqual(frame, { phase: 'agent', revision: 8, tree: 'Vista recuperada', actionConfirmation: 'unknown' })
  assert.deepEqual(payloads, [action, {}])
  assert.deepEqual(warn.mock.calls.map(call => call.arguments), [
    [JSON.stringify({ event: 'runner.browser_retry', status: 503 })],
  ])
})

test('el broker obtiene el ID token para una audiencia distinta del destino, o usa el origen por defecto', async t => {
  const auth = new GoogleAuth()
  const audiences: string[] = []
  t.mock.method(auth, 'getIdTokenClient', async (audience: string) => {
    audiences.push(audience)
    return { idTokenProvider: { fetchIdToken: async (target: string) => {
      assert.equal(target, audience)
      return 'synthetic-token'
    } } }
  })
  const callbacks = new URL('https://qa---callbacks.example')
  assert.equal(await (await callbackAuthentication(auth, callbacks, 'https://callbacks.example'))(), 'synthetic-token')
  assert.equal(await (await callbackAuthentication(auth, callbacks))(), 'synthetic-token')
  assert.deepEqual(audiences, ['https://callbacks.example', callbacks.origin])
})

test('el broker reenvía los puentes F2 con el token del lanzamiento y solo por las rutas permitidas', async t => {
  const token = 'a'.repeat(64)
  const envelope = { launch: { userId: 'owner', missionId: 'mission', seq: 1 }, payload: {} }
  const seen: string[] = []
  const callbacks = createServer(async (req, res) => {
    assert.equal(req.headers['x-nexo-runner-token'], token)
    let raw = ''
    for await (const chunk of req) raw += chunk
    assert.deepEqual(JSON.parse(raw), envelope)
    seen.push(req.url!)
    res.setHeader('content-type', 'application/json').end(JSON.stringify({ ok: true }))
  })
  callbacks.listen(0, '127.0.0.1')
  await once(callbacks, 'listening')
  t.after(() => { callbacks.closeAllConnections(); callbacks.close() })
  const broker = await startBroker({
    callbacks: new URL('http://127.0.0.1:' + (callbacks.address() as AddressInfo).port),
    project: 'test-project', auth: new GoogleAuth(), host: '127.0.0.1', port: 0,
  })
  t.after(broker.close)
  const call = (endpoint: string, suppliedToken = token) => fetch(
    'http://127.0.0.1:' + broker.port + '/internal/runner/' + endpoint,
    { method: 'POST', headers: { 'content-type': 'application/json', 'x-nexo-runner-token': suppliedToken }, body: JSON.stringify(envelope) })
  for (const endpoint of ['inputs', 'connector', 'browser']) {
    const response = await call(endpoint)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true })
  }
  assert.equal((await call('browser', 'invalid')).status, 403)
  assert.equal((await call('unlisted')).status, 404)
  assert.deepEqual(seen, ['/internal/runner/inputs', '/internal/runner/connector', '/internal/runner/browser'])
})

test('registra el estado HTTP de Vertex sin incluir el error ni la carga del turno', async t => {
  const warn = t.mock.method(console, 'warn', () => {})
  const auth = new GoogleAuth()
  t.mock.method(auth, 'getClient', async () => ({ request: async () => {
    throw Object.assign(new Error('detalle privado upstream'), { response: { status: 404 } })
  } }))
  const callbacks = createServer((_, res) => {
    res.end(JSON.stringify({ mission: { model: 'claude-sonnet-5-5', execution: { provider: 'gemini' } } }))
  }).listen(0, '127.0.0.1')
  await once(callbacks, 'listening')
  t.after(() => { callbacks.closeAllConnections(); callbacks.close() })
  const broker = await startBroker({
    callbacks: new URL('http://127.0.0.1:' + (callbacks.address() as AddressInfo).port),
    project: 'test-project', auth, host: '127.0.0.1', port: 0,
  })
  t.after(broker.close)
  const response = await fetch('http://127.0.0.1:' + broker.port + '/internal/model', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-nexo-runner-token': 'a'.repeat(64) },
    body: JSON.stringify({ launch: { userId: 'owner', missionId: 'mission', seq: 1 },
      payload: { max_tokens: 512, messages: [{ role: 'user', content: 'prompt privado' }] } }),
  })
  assert.equal(response.status, 404)
  await response.body?.cancel()
  assert.deepEqual(warn.mock.calls.map(call => JSON.parse(call.arguments[0])), [
    { event: 'runner.vertex_failed', missionId: 'mission', seq: 1, model: 'claude-sonnet-5-5', status: 404 },
  ])
})

test('Claude personal transmite SSE y herramientas al relay, solo para el UID autenticado por callbacks', async t => {
  const ownerUid = 'accounts.google.com:100000000000000000001'
  const received: unknown[] = []
  const upstream = createServer(async (req, res) => {
    if (req.url === '/internal/runner/state') {
      const { userId } = JSON.parse((await body(req, 65_536)).toString())
      res.end(JSON.stringify({ mission: { userId, model: 'claude-opus-5-5', execution: { provider: 'claude-personal' } } }))
      return
    }
    const data = JSON.parse((await body(req, 65_536)).toString())
    received.push({ path: req.url, headers: req.headers, data })
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end('event: content_block_start\ndata: {"content_block":{"type":"tool_use","name":"read"}}\n\n')
  }).listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  t.after(() => { upstream.closeAllConnections(); upstream.close() })
  const url = new URL('http://127.0.0.1:' + (upstream.address() as { port: number }).port)
  const options = { callbacks: url, project: 'mov-dev19', auth: new GoogleAuth(), port: 0, host: '127.0.0.1',
    claudePersonal: { url, ownerUid, authenticate: async () => 'fake-internal-id-token' } }
  for (const invalid of ['', 'owner/path', 'a'.repeat(129)]) {
    await assert.rejects(startBroker({ ...options, claudePersonal: { ...options.claudePersonal, ownerUid: invalid } }), /UID del propietario/)
  }
  const broker = await startBroker(options)
  t.after(broker.close)
  const payload = { stream: true, tools: [{ name: 'read', input_schema: { type: 'object' } }], messages: [] }
  const call = (userId: string) => fetch('http://127.0.0.1:' + broker.port + '/internal/model', {
    method: 'POST', headers: { 'x-nexo-runner-token': 'a'.repeat(64) },
    body: JSON.stringify({ launch: { userId, missionId: 'mission', seq: 1 }, payload }),
  })
  assert.equal((await call('other-user')).status, 403)
  for (const invalid of ['', 'owner/path', 'a'.repeat(129)]) assert.equal((await call(invalid)).status, 502)
  assert.equal(received.length, 0)
  const response = await call(ownerUid)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'text/event-stream')
  assert.match(await response.text(), /tool_use/)
  const [request] = received as { path: string; headers: Record<string, string>; data: unknown }[]
  assert.equal(request.path, '/v1/messages')
  assert.equal(request.headers.authorization, 'Bearer fake-internal-id-token')
  assert.equal(request.headers['x-nexo-owner-uid'], ownerUid)
  assert.equal(request.headers['x-nexo-runner-token'], undefined)
  assert.deepEqual(request.data, { ...payload, model: 'claude-opus-5-5' })
})
