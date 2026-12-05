import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import { readClaudeStream } from './claude.ts'
import { conversationOutput } from './conversation.ts'
import { ModelFormatError, parseModelJson } from './model.ts'

test('emite la respuesta de chat sin mostrar el marcador ni esperar al resultado', () => {
  const deltas: string[] = []
  const output = conversationOutput(delta => deltas.push(delta))
  output.push('CH')
  output.push('AT\nHola')
  assert.deepEqual(deltas, ['Hola'])
  output.push(' mundo')
  assert.deepEqual(output.finish('CHAT\nHola mundo'), { answer: 'Hola mundo', escalate: false })
  assert.deepEqual(deltas, ['Hola', ' mundo'])
})

test('escala solo ante la marca completa, sin crear una misión a partir de una cita o salida parcial', () => {
  const output = conversationOutput(() => assert.fail('La marca no se muestra'))
  output.push('MISION')
  assert.equal(output.finish('MISION').escalate, true)
  assert.equal(output.finish('La palabra MISION').escalate, false)
  const project = conversationOutput(() => assert.fail('No muestra la marca de proyecto'))
  project.push('PROYECTO_')
  project.push('WEB')
  assert.deepEqual(project.finish('PROYECTO_WEB'), { escalate: true, project: 'web', answer: '' })
})

test('separa el gráfico validado del texto incluso si la marca llega fragmentada', () => {
  const chart = { title: 'Incidencias', points: [{ label: 'A', value: 0 }, { label: 'B', value: 12 }] }
  const deltas: string[] = []
  const output = conversationOutput(delta => deltas.push(delta))
  const json = JSON.stringify(chart)
  for (const delta of ['CHAT\nDatos', '\nNEXO_', 'CHART\n', json]) output.push(delta)
  assert.deepEqual(deltas, ['Datos'])
  assert.deepEqual(output.finish('CHAT\nDatos\nNEXO_CHART\n' + json), { escalate: false, answer: 'Datos', chart })
  assert.deepEqual(output.finish('CHAT\nDatos\nNEXO_CHART\n{"points":[]}'), { escalate: false, answer: 'Datos' })
})

test('anuncia el Lienzo mientras genera, valida el artefacto y no transmite su JSON', () => {
  const artifact = { title: 'Diseño', sections: [{ title: 'Portada', body: 'Ideas para la portada.' }] }
  const seen: string[] = []
  const output = conversationOutput(delta => seen.push(delta), () => seen.push('Lienzo'))
  const text = 'CHAT\nPropuesta\nNEXO_ARTIFACT\n' + JSON.stringify(artifact)
  output.push(text.slice(0, 20))
  output.push(text.slice(20))
  assert.deepEqual(seen, ['Propuesta', 'Lienzo'])
  assert.deepEqual(output.finish(text), { escalate: false, answer: 'Propuesta', artifact })
  assert.deepEqual(output.finish('CHAT\nPropuesta\nNEXO_ARTIFACT\n{"html":"<script>x</script>"}'), { escalate: false, answer: 'Propuesta' })
  const direct = conversationOutput(() => assert.fail('No transmite JSON sin introducción'))
  direct.push('CHAT\nNEXO_ART')
  direct.push('IFACT\n' + JSON.stringify(artifact))
  assert.deepEqual(direct.finish('CHAT\nNEXO_ARTIFACT\n' + JSON.stringify(artifact)), { escalate: false, answer: 'He preparado un artefacto.', artifact })
})

test('acepta JSON envuelto por Markdown y diagnostica JSON incompleto', () => {
  assert.deepEqual(parseModelJson('\x60\x60\x60json\n{"ok":true}\n\x60\x60\x60'), { ok: true })
  assert.throws(() => parseModelJson('{"ok":'), ModelFormatError)
})

test('Claude entrega deltas, pero un cierre sin resultado nunca se considera completo', async () => {
  const deltas: string[] = []
  const input = Readable.from(['{"type":"heartbeat"}\n{"type":"de', 'lta","text":"Hola"}\n'])
  await assert.rejects(readClaudeStream(input, text => deltas.push(text)), { status: 502 })
  assert.deepEqual(deltas, ['Hola'])
  assert.equal((await readClaudeStream(Readable.from(['{"type":"error","status":504}\n']))).status, 504)
})
