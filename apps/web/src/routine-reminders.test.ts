import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isRoutineResult } from './routine-reminders.ts'
import type { Mission } from './mission-types.ts'
import type { Rule } from './live-automations.tsx'

test('separa ejecuciones antiguas, actuales y runner sin confundir el encargo que crea la rutina', () => {
  const rule = { id: 'btc', trigger: { kind: 'interval', everyMinutes: 5 } } as Rule
  const mission = { id: 'run', state: 'completed' } as Mission
  assert.equal(isRoutineResult(mission, [rule], []), false)
  assert.equal(isRoutineResult({ ...mission, routineRun: true }, [], []), true)
  assert.equal(isRoutineResult({ ...mission, routineId: 'btc' }, [rule], []), true)
  assert.equal(isRoutineResult(mission, [rule], [{ id: 'r', ruleId: 'btc', title: 'Bitcoin', state: 'fired', at: 1, missionId: 'run' }]), true)
})
