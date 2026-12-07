import assert from 'node:assert/strict'
import test from 'node:test'
import { attentionCardSummary, attentionCardTitle, sumAttentionCount } from './live-attention.ts'

test('suma pendientes sin propagar NaN ni valores negativos', () => {
  assert.equal(sumAttentionCount([{ pending: 2 }, {}, { pending: Number.NaN }, { pending: -1 }], 3), 5)
})

test('el título de atención usa la pregunta y la limita a la primera frase', () => {
  assert.equal(attentionCardTitle('Aprobación', '¿Puedes aprobar el envío? Hay más contexto.', 'Preparar la entrega'), '¿Puedes aprobar el envío?')
  assert.equal(attentionCardTitle('Decisión', 'Pregunta extensa.', 'Preparar la entrega'), 'Pregunta extensa.')
  assert.equal(attentionCardTitle('Aprobación', undefined, 'Preparar la entrega'), 'Aprobación: Preparar la entrega')
  assert.equal(attentionCardTitle('Decisión', 'x'.repeat(100), 'Preparar la entrega').length, 90)
})

test('dos aprobaciones con el mismo paso conservan preguntas distintas', () => {
  const first = attentionCardTitle('Aprobación', '¿Registrar la entrega interna?', 'Preparar la entrega')
  const second = attentionCardTitle('Aprobación', '¿Aprobar el envío al cliente?', 'Preparar la entrega')
  assert.notEqual(first, second)
  assert.equal(first, '¿Registrar la entrega interna?')
  assert.equal(second, '¿Aprobar el envío al cliente?')
})

test('el resumen del bloqueo continúa tras la primera frase o usa una alternativa', () => {
  assert.equal(attentionCardSummary('Falta acceso al panel. Puede usarse una fuente de muestra.', 'Resolver el acceso.'), 'Puede usarse una fuente de muestra.')
  assert.equal(attentionCardSummary('Falta acceso al panel.', 'Resolver el acceso.'), 'Resolver el acceso.')
})
