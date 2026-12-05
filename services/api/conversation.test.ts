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
