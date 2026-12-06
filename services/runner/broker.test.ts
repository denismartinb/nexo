import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { GoogleAuth } from 'google-auth-library'
import { body, startBroker } from './broker.ts'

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
