import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { modelJsonShape, parseModelJson, parseReviewProblems } from './model-json.ts'

test('la revisión admite JSON completo con o sin una cerca Markdown', () => {
  const schema = z.array(z.string().max(1200)).max(20)
  for (const response of ['[]', ' \n[]\n ', '```json\n[]\n```', '```\n[]\n```', '```JSON\n["Contraste"]\n```']) {
    assert.deepEqual(schema.parse(parseModelJson(response)), response.includes('Contraste') ? ['Contraste'] : [])
  }
})

test('la corrección conserva las mismas restricciones de estructura y contenido', () => {
  const schema = z.array(z.strictObject({ path: z.string(), text: z.string().max(10) })).min(1)
  assert.deepEqual(schema.parse(parseModelJson('```json\n[{"path":"src/a.ts","text":"original"}]\n```')),
    [{ path: 'src/a.ts', text: 'original' }])
  for (const response of ['```json\n{"problemas":[]}\n```', '```json\n[]\n```',
    '```json\n[{"path":"src/a.ts","text":"demasiado largo"}]\n```']) {
    assert.throws(() => schema.parse(parseModelJson(response)))
  }
})

test('no rescata JSON parcial de explicaciones ni respuestas truncadas', () => {
  for (const response of ['Aquí está: []', '```json\n[]', '```json\n[]\n```\nOtro texto', '["incompleto"', '[] []']) {
    assert.throws(() => parseModelJson(response))
  }
  assert.throws(() => parseModelJson(' '.repeat(250_001)), /límite/)
})

test('normaliza la revisión sin perder incidencias ni convertir objetos ambiguos en éxito', () => {
  assert.deepEqual(parseReviewProblems('[]'), [])
  assert.deepEqual(parseReviewProblems('{"problems":[]}'), [])
  assert.deepEqual(parseReviewProblems('["Contraste",{"problem":"Foco","where":"menú"}]'),
    ['Contraste', '{"problem":"Foco","where":"menú"}'])
  for (const text of ['{}', '{"ok":true}', '{"problems":[],"other":"incidencia"}', '[{}]', '[null]', '[true]', '[""]',
    JSON.stringify(['x'.repeat(1201)]), JSON.stringify(Array(21).fill('Incidencia'))]) {
    assert.throws(() => parseReviewProblems(text))
  }
})

test('el diagnóstico de formato nunca conserva texto, claves, ubicaciones ni valores del modelo', () => {
  assert.deepEqual(modelJsonShape('[{"private-path":"private-value"}]'),
    { validJson: true, kind: 'array', count: 1, itemTypes: ['object'] })
  assert.deepEqual(modelJsonShape('{"private-path":"private-value"}'), { validJson: true, kind: 'object' })
  assert.deepEqual(modelJsonShape('private-path private-value'), { validJson: false })
})
