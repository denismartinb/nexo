import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { GoogleAuth } from 'google-auth-library'
import { readdirSync, readFileSync } from 'node:fs'
import { body, callbackAuthentication, endpoints, startBroker } from './broker.ts'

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
  for (const endpoint of ['inputs', 'connector', 'browser', 'artifact-tool']) {
    const response = await call(endpoint)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true })
  }
  assert.equal((await call('browser', 'invalid')).status, 403)
  assert.equal((await call('unlisted')).status, 404)
  assert.equal((await call('artifact-tool-extra')).status, 404)
  assert.deepEqual(seen, ['/internal/runner/inputs', '/internal/runner/connector', '/internal/runner/browser', '/internal/runner/artifact-tool'])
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

test('el broker reenvía cada ruta /internal/runner/* que usa el Runner (P16/P17 faltaban)', () => {
  const files = [...readdirSync('.').filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts')),
    ...readdirSync('tools').filter(f => f.endsWith('.ts')).map(f => 'tools/' + f)]
  const used = new Set<string>()
  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    for (const m of source.matchAll(/command(?:<[^(]*?>)?\('([a-z-]+)'/g)) used.add(m[1])
    for (const m of source.matchAll(/'\/internal\/runner\/([a-z-]+)'/g)) if (!['review', 'revise'].includes(m[1])) used.add(m[1])
  }
  assert.ok(used.size > 10, 'encuentra las rutas: ' + [...used].join(', '))
  assert.deepEqual([...used].filter(path => !endpoints.has(path)), [])
})
