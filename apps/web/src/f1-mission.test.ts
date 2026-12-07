import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AttentionItem, MissionEvent, MissionSummary } from '@nexo/contracts'
import { missionFromEvents } from './brisa/f1-mission.ts'

const mission: MissionSummary = { id: 'm', title: 'Un encargo', state: 'running', attentionCount: 0, origin: 'user', createdAt: 1, updatedAt: 5 }
const item: AttentionItem = { id: 'a', missionId: 'm', kind: 'approval', title: '¿Envío el correo?', state: 'open', createdAt: 7, options: [] }
const delta: MissionEvent = { type: 'message.delta', missionId: 'm', at: 6, seq: 1, messageId: 'draft', text: 'Hola' }

test('el chat conserva la sesión FULL al hidratar una misión del Runner', () => {
  const browserUrl = 'https://example.org/login'
  assert.equal(missionFromEvents({ ...mission, browserUrl }, { ...mission, updatedAt: 6 }).browserUrl, browserUrl)
})
const attention: MissionEvent = { type: 'attention.requested', missionId: 'm', at: 7, seq: 2, item }
const usage: MissionEvent = { type: 'usage.updated', missionId: 'm', at: 8, seq: 3, usage: { costCents: 34, budgetCents: 100, inputTokens: 21, outputTokens: 2, cachedTokens: 0 } }

test('una decisión pospuesta se oculta hasta que vuelve la misma solicitud', () => {
  const deferred: MissionEvent = { type: 'attention.deferred', missionId: 'm', at: 8, seq: 3, itemId: item.id }
  const events: MissionEvent[] = [attention, deferred]
  assert.deepEqual(missionFromEvents({ ...mission, events }, undefined, undefined, [item]).f1?.attention, [])
  events.push({ ...attention, at: 10, seq: 4 })
  assert.deepEqual(missionFromEvents({ ...mission, events }).f1?.attention, [item])
})

test('conserva el origen de rutina para separar sus resultados de Encargos', () => {
  assert.equal(missionFromEvents({ ...mission, origin: 'routine' }).routineRun, true)
  assert.equal(missionFromEvents(mission).routineRun, false)
})

test('ancla la salida entre los mensajes del hilo aunque llegue también por SSE', () => {
  const output: MissionEvent = { type: 'thread.item', missionId: 'm', at: 7, seq: 2,
    item: { kind: 'output', id: 'card', at: 7, component: 'steps',
      props: { title: 'Pasos', items: [{ id: 'read', text: 'Leer', owner: 'user', done: false }] } } }
  const reply: MissionEvent = { type: 'message.completed', missionId: 'm', at: 8, seq: 3,
    messageId: 'reply', role: 'user', text: 'Gracias' }
  const view = missionFromEvents({ ...mission, events: [delta, output, reply] }, undefined, new Map([[2, output]]))
  assert.deepEqual(view.outputs, [{ item: output.item, index: 1 }])
})

test('mezcla el historial y el SSE sin repetir texto y decide por secuencia, no por orden de llegada', () => {
  const more: MissionEvent = { ...delta, seq: 4, at: 9, text: ', Ana' }
  const interleaved = new Map([[4, more], [3, usage], [2, attention], [1, delta]])
  const view = missionFromEvents({ ...mission, events: [delta] }, undefined, interleaved)
  assert.deepEqual(view.chat, [{ role: 'assistant', text: 'Hola, Ana' }])
  assert.equal(view.f1?.costCents, 34)
  assert.equal(view.state, 'waiting')
  assert.deepEqual(view.f1?.attention, [item])
})

test('una aprobación resuelta no reaparece si el GET de atención llegó tarde', () => {
  const resolved: MissionEvent = { type: 'attention.resolved', missionId: 'm', at: 10, seq: 4, itemId: 'a', resolution: { choice: 'approve', by: 'user' } }
  const latest: MissionSummary = { ...mission, state: 'paused', updatedAt: 11 }
  const view = missionFromEvents({ ...mission, events: [attention, usage] }, latest, new Map([[4, resolved]]), [item])
  assert.equal(view.state, 'paused')
  assert.deepEqual(view.f1?.attention, [])
})

test('una misión fallida o pausada no cuenta una atención histórica abierta', () => {
  for (const state of ['failed', 'paused'] as const) {
    const view = missionFromEvents({ ...mission, state, attentionCount: 1, updatedAt: 12, events: [attention] }, undefined, undefined, [item])
    assert.deepEqual(view.f1?.attention, [])
    assert.equal(view.f1?.attentionCount, 0)
  }
})

test('ancla la aprobación entre el borrador y la pregunta posterior', () => {
  const question: MissionEvent = { type: 'message.completed', missionId: 'm', at: 9, seq: 4, messageId: 'question', role: 'user', text: 'Espera a que lo revise.' }
  const view = missionFromEvents({ ...mission, events: [delta, attention, question] })
  assert.equal(view.f1?.attentionAt[item.id], 1)
  assert.deepEqual(view.chat.map(message => message.text), ['Hola', 'Espera a que lo revise.'])
})

test('conserva el acuse de aprobación y respeta un fallo no reintentable', () => {
  const resolved: MissionEvent = { type: 'attention.resolved', missionId: 'm', at: 8, seq: 3, itemId: 'a', resolution: { choice: 'reject', by: 'user' } }
  const failure: MissionEvent = { type: 'mission.failed', missionId: 'm', at: 9, seq: 4, message: 'No se autorizó.', retryable: false }
  const view = missionFromEvents({ ...mission, state: 'failed', updatedAt: 10, events: [attention, resolved, failure] })
  assert.equal(view.chat.at(-1)?.text, 'De acuerdo. Ese paso no se hará.')
  assert.equal(view.f1?.retryable, false)
  assert.equal(view.f1?.error, failure.message)
})

test('una credencial pendiente aparece como atención y deja un acuse sin datos sensibles', () => {
  const credential = { ...item, kind: 'credential' as const, credentialOrigin: 'https://example.com' }
  const requested = { ...attention, item: credential } as MissionEvent
  const pending = missionFromEvents({ ...mission, events: [requested] })
  assert.deepEqual(pending.f1?.attention, [credential])
  const resolved: MissionEvent = { type: 'attention.resolved', missionId: 'm', at: 10, seq: 4, itemId: 'a', resolution: { choice: 'submitted', by: 'user' } }
  const view = missionFromEvents({ ...mission, events: [requested, resolved] })
  assert.deepEqual(view.f1?.attention, [])
  assert.equal(view.chat.at(-1)?.text, 'Recibí tu autorización para usar la credencial.')
})
