import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test, { type TestContext } from 'node:test'
import type { GoogleAuth } from 'google-auth-library'
import { startVertex } from './vertex.ts'

async function fixture(t: TestContext) {
  const calls: { data: Record<string, unknown>; url: string }[] = []
  const auth = { getClient: async () => ({ request: async (input: typeof calls[number]) => {
    calls.push(input)
    return { status: 200, headers: new Headers({ 'content-type': 'application/json' }), data: Readable.from(['fixture']) }
  } }) } as unknown as GoogleAuth
  const proxy = await startVertex(auth, 'local-fixture')
  t.after(proxy.close)
  const send = (max_tokens: unknown) => fetch(proxy.url + '/v1/messages', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': proxy.key },
    body: JSON.stringify({ max_tokens, model: 'claude-opus-5-5', messages: [] }),
  })
  return { calls, send }
}

test('la pasarela conserva el límite solicitado para no truncar archivos de herramientas', async t => {
  const { calls, send } = await fixture(t)
  const response = await send(20_000)
  assert.equal(response.status, 200)
  assert.equal(await response.text(), 'fixture')
  assert.equal(calls[0].data.max_tokens, 20_000)
  assert.match(calls[0].url, /locations\/global\/publishers\/anthropic\/models\/claude-opus-5-5/)
})

test('rechaza límites inválidos o excesivos antes de llamar al proveedor, sin recortarlos', async t => {
  const { calls, send } = await fixture(t)
  for (const tokens of [0, -1, 1.5, null, undefined, 65_537, '16384']) {
    const response = await send(tokens)
    assert.equal(response.status, 400)
    await response.body?.cancel()
  }
  assert.equal(calls.length, 0)
})

test('un 400 de Vertex devuelve y registra su motivo; un 500 no expone nada', async t => {
  for (const [status, body, expected] of [
    [400, JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'max_tokens: must be greater than thinking budget' } }), 'max_tokens: must be greater than thinking budget'],
    [400, JSON.stringify([{ error: { code: 400, message: 'Unsupported parameter: output_config.effort', status: 'INVALID_ARGUMENT' } }]), 'Unsupported parameter: output_config.effort'],
    [500, 'interno con datos', 'El modelo no ha podido completar la solicitud.'],
  ] as const) {
    const auth = { getClient: async () => ({ request: async () => {
      throw Object.assign(new Error(String(status)), { response: { status, headers: new Headers(), data: Readable.from([body]) } })
    } }) } as unknown as GoogleAuth
    const proxy = await startVertex(auth, 'local-fixture')
    t.after(proxy.close)
    const logs: string[] = []
    const log = console.log
    console.log = (line: string) => { logs.push(line) }
    try {
      const response = await fetch(proxy.url + '/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': proxy.key },
        body: JSON.stringify({ max_tokens: 10, messages: [] }) })
      assert.equal(response.status, status)
      assert.equal((await response.json()).error.message, expected)
    } finally { console.log = log }
    assert.equal(logs.some(l => l.includes('"model.error"')), status === 400)
  }
})
