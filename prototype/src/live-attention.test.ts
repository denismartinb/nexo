import assert from 'node:assert/strict'
import test from 'node:test'
import { attentionCardTitle, sumAttentionCount } from './live-attention.ts'

test('suma pendientes sin propagar NaN ni valores negativos', () => {
  assert.equal(sumAttentionCount([{ pending: 2 }, {}, { pending: Number.NaN }, { pending: -1 }], 3), 5)
})

test('el título de atención prioriza el paso y limita la primera frase de la pregunta', () => {
  assert.equal(attentionCardTitle('Aprobar el envío', 'Pregunta extensa.'), 'Aprobar el envío')
  assert.equal(attentionCardTitle(undefined, '¿Puedes aprobar el envío? Hay más contexto.'), '¿Puedes aprobar el envío?')
  assert.equal(attentionCardTitle(undefined, 'x'.repeat(100)).length, 90)
})
