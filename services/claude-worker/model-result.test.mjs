import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readModelResult } from './model-result.mjs'

test('distingue timeout, cuota y fallo del SDK sin devolver el error bruto', async () => {
  const controller = new AbortController()
  async function* broken() { throw new Error('detalle sin sanear') }
  await assert.rejects(readModelResult(broken(), controller.signal), { status: 502, message: 'Falló el proceso de Claude.' })
  controller.abort()
  await assert.rejects(readModelResult(broken(), controller.signal), { status: 504, message: 'Claude superó el tiempo de respuesta.' })
  const quota = [{ type: 'assistant', error: 'rate_limit' }]
  await assert.rejects(readModelResult(quota, new AbortController().signal), { status: 429 })
})
