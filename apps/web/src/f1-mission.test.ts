import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AttentionItem, MissionEvent, MissionSummary } from '@nexo/contracts'
import { missionFromEvents } from './brisa/f1-mission.ts'

const mission: MissionSummary = { id: 'm', title: 'Un encargo', state: 'running', attentionCount: 0, origin: 'user', createdAt: 1, updatedAt: 5 }
const item: AttentionItem = { id: 'a', missionId: 'm', kind: 'approval', title: '¿Envío el correo?', state: 'open', createdAt: 7, options: [] }
const delta: MissionEvent = { type: 'message.delta', missionId: 'm', at: 6, seq: 1, messageId: 'draft', text: 'Hola' }
const attention: MissionEvent = { type: 'attention.requested', missionId: 'm', at: 7, seq: 2, item }
const usage: MissionEvent = { type: 'usage.updated', missionId: 'm', at: 8, seq: 3, usage: { costCents: 34, budgetCents: 100, inputTokens: 21, outputTokens: 2, cachedTokens: 0 } }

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
