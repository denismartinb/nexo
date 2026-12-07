import test from 'node:test'
import assert from 'node:assert/strict'
import { filterMissions, missionDateGroup, needsYou } from './brisa/mission-list.ts'
import type { Mission } from './mission-types'
const mission = (id: string, goal: string, state: Mission['state'], createdAt: number) =>
  ({ id, goal, state, createdAt, decisions: [], steps: {}, plan: [], chat: [], events: [] }) as Mission
test('misiones: búsqueda con acentos, filtros combinados y orden sin mutar', () => {
  const items = [mission('one', 'Viaje a Málaga', 'completed', 1), mission('two', 'Informe de gastos', 'running', 3),
    { ...mission('three', 'Revisar contrato', 'waiting', 2), decisions: [{ id: 'd', stepId: 's', version: 1, expiresAt: 100 }] }]
  assert.equal(needsYou(items[2]), true)
  assert.deepEqual(filterMissions(items, 'Todas', 'malaga').map(item => item.id), ['one'])
  assert.deepEqual(filterMissions(items, 'Esperan tu OK', '').map(item => item.id), ['three'])
  assert.deepEqual(filterMissions(items, 'En curso', '').map(item => item.id), ['two', 'three'])
  assert.deepEqual(filterMissions(items, 'Hechas', 'viaje').map(item => item.id), ['one'])
  assert.deepEqual(items.map(item => item.id), ['one', 'two', 'three'])
})
test('grupos usan días locales y semana natural que empieza en lunes', () => {
  const now = new Date(2026, 11, 9, 15).getTime()
  assert.equal(missionDateGroup(new Date(2026, 11, 9, 0).getTime(), now), 'Hoy')
  assert.equal(missionDateGroup(new Date(2026, 11, 7, 0).getTime(), now), 'Esta semana')
  assert.equal(missionDateGroup(new Date(2026, 11, 6, 23, 59).getTime(), now), 'Anteriores')
})
