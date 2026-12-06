import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { GoogleAuth } from 'google-auth-library'
import { startBroker } from './broker.ts'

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
