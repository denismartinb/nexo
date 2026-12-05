import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeSnapshot } from './live-sync.ts'

test('el plan reciente de SSE prevalece sobre un sondeo retrasado aun cuando la cantidad de eventos coincide', () => {
  const queued = { id: 'mission', state: 'queued', plan: [], events: [{ id: 1 }] }
  const running = { ...queued, state: 'running', plan: [1], events: [{ id: 5 }] }
  assert.equal(mergeSnapshot(queued, running), running)
  assert.equal(mergeSnapshot(running, queued), running)
  assert.equal(mergeSnapshot(running, { ...queued, id: 'another' }).id, 'another')
})

test('un sondeo anterior no borra un fragmento del mismo paso publicado por SSE', () => {
  const previous = { id: 'mission', events: [{ id: 2 }], activity: { heartbeatAt: 100 } }
  const newer = { ...previous, activity: { heartbeatAt: 200 } }
  assert.equal(mergeSnapshot(newer, previous), newer)
  assert.equal(mergeSnapshot(previous, newer), newer)
})
