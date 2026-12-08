import assert from 'node:assert/strict'
import test from 'node:test'
import { addReceipt, callCostMicroCents, priceKey } from './model-calls.ts'

test('P03 · U-C1: coste con caché, tramo largo de Haiku y modelos sin precio', () => {
  // Opus 5.5: 4 $ entrada, 20 $ salida, 0,20 $ caché leída, 5 $ caché escrita (por millón).
  assert.equal(callCostMicroCents('claude-opus-5-5', { inputTokens: 1_000_000, outputTokens: 0, cachedTokens: 0 }), 400 * 1_000_000)
  assert.equal(callCostMicroCents('claude-opus-5-5', { inputTokens: 8000, outputTokens: 2000, cachedTokens: 3000, cacheCreationTokens: 4000 }), 6_460_000)
  // Haiku 5.5: ×5 por encima de 100.000 tokens de entrada en la petición.
  const short = callCostMicroCents('claude-haiku-5-5', { inputTokens: 100_000, outputTokens: 1000, cachedTokens: 0 })!
  const long = callCostMicroCents('claude-haiku-5-5', { inputTokens: 100_001, outputTokens: 1000, cachedTokens: 0 })!
  assert.ok(long > short * 4.9, 'el tramo largo multiplica por 5')
  assert.equal(callCostMicroCents('claude-fable-5-2', { inputTokens: 1_000_000, outputTokens: 1_000_000, cachedTokens: 0 }), 4800 * 1_000_000)
  assert.equal(callCostMicroCents('modelo-inventado', { inputTokens: 1, outputTokens: 1, cachedTokens: 0 }), undefined)
  assert.equal(priceKey('scripted'), 'claude-opus-5-5')
  assert.equal(priceKey('toString'), undefined, 'no confunde propiedades heredadas con modelos')
})

test('P03 · recibo por modelo acumula llamadas, tokens y coste sin mutar el anterior', () => {
  const first = addReceipt(undefined, 'claude-haiku-5-5', { inputTokens: 10, outputTokens: 5, cachedTokens: 2 }, 7)
  const second = addReceipt(first, 'claude-haiku-5-5', { inputTokens: 1, outputTokens: 1, cachedTokens: 0 }, 3)
  assert.deepEqual(first['claude-haiku-5-5'].calls, 1)
  assert.deepEqual(second['claude-haiku-5-5'], { calls: 2, inputTokens: 11, outputTokens: 6, cachedTokens: 2, costMicroCents: 10 })
})

test('línea base 8-dic: el registro de una llamada sin latencia ni parada (revisor de entrega) no lleva undefined', async () => {
  const { modelCallEvent } = await import('./model-calls.ts')
  const { assertFirestoreValue } = await import('./runner-store.ts')
  const record = modelCallEvent('m', 't', 'claude-opus-5-5', { inputTokens: 10, outputTokens: 2, cachedTokens: 0 }, 50)
  assert.doesNotThrow(() => assertFirestoreValue(record, 'turns/t'))
  assert.equal('latencyMs' in record, false)
  assert.throws(() => assertFirestoreValue({ a: { b: undefined } }, 'x'), /a\.b/)
})
