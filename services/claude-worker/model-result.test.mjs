import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readModelResult } from './model-result.mjs'

test('no devuelve texto parcial cuando el SDK agota tokens', async () => {
  const result = [{ type: 'result', subtype: 'success', stop_reason: 'max_tokens', result: '| Característica | AutoGen' }]
  await assert.rejects(readModelResult(result, new AbortController().signal), { status: 422 })
})

test('solo transmite deltas de texto y conserva el resultado final del SDK', async () => {
  const received = []
  const result = [
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Interno' } } },
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hola' } } },
    { type: 'result', subtype: 'success', stop_reason: 'end_turn', result: 'Hola mundo' },
  ]
  assert.deepEqual(await readModelResult(result, new AbortController().signal, delta => received.push(delta)), { text: 'Hola mundo' })
  assert.deepEqual(received, ['Hola'])
})

test('distingue timeout, cuota y fallo del SDK sin devolver el error bruto', async () => {
  const controller = new AbortController()
  async function* broken() { throw new Error('detalle sin sanear') }
  await assert.rejects(readModelResult(broken(), controller.signal), { status: 502, message: 'Falló el proceso de Claude.' })
  controller.abort()
  await assert.rejects(readModelResult(broken(), controller.signal), { status: 504, message: 'Claude superó el tiempo de respuesta.' })
  const quota = [{ type: 'assistant', error: 'rate_limit' }]
  await assert.rejects(readModelResult(quota, new AbortController().signal), { status: 429 })
})
