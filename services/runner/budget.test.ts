import assert from 'node:assert/strict'
import test from 'node:test'
import { addUsage, emptyUsage } from './budget.ts'

test('acumula la salida, la caché y el coste de Opus y de búsqueda', () => {
  assert.deepEqual(addUsage(emptyUsage(25), 'claude-opus-5-5', {
    input_tokens: 1000, output_tokens: 2000, cache_read_input_tokens: 3000, cache_creation_input_tokens: 4000,
  }, 0.4), { inputTokens: 8000, outputTokens: 2000, cachedTokens: 3000, costCents: 8.55, budgetCents: 25 })
})
