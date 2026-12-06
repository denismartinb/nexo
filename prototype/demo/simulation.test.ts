import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultPermissions, deliveryOutcome, deliveryRequest, example, permissionIssue, steps, stepState } from './simulation.ts'
import { missionPlan, replanAt } from './mission-plan.ts'

test('el plan abre tres ramas en paralelo y la entrega espera a todas', () => {
  const branches = steps.slice(1, 4)
  const delivery = steps[4]
  assert.deepEqual(branches.map(step => stepState(step, 1000, 'pending')), ['En cola', 'En cola', 'En cola'])
  assert.deepEqual(branches.map(step => stepState(step, 2000, 'pending')), ['En curso', 'En curso', 'En curso'])
  assert.equal(stepState(delivery, 7999, 'approved'), 'En cola')
  assert.equal(stepState(delivery, 8000, 'pending'), 'Necesita decisión')
})

test('la aprobación completa la entrega y el rechazo la detiene sin cambiar ramas', () => {
  const request = deliveryRequest(example)
  assert.equal(request.mission, example.id)
  assert.equal(stepState(steps[4], 8000, deliveryOutcome({ ...request, result: 'Aprobar' })), 'Completado')
  assert.equal(stepState(steps[4], 8000, deliveryOutcome({ ...request, result: 'Rechazar' })), 'Detenido')
  assert.equal(stepState(steps[2], 8000, 'rejected'), 'Completado')
})

test('un hallazgo inserta un nodo no previsto sin pedir permiso y bloquea la regresión hasta corregirlo', () => {
  const mission = { ...example, started: 1, mode: 'professional' as const }
  const before = missionPlan(mission, replanAt, {})
  const after = missionPlan(mission, replanAt + 1, {})
  assert.equal(before.version, 1)
  assert.ok(!before.nodes.some(node => node.id === 'a11y'))
  assert.equal(after.version, 2)
  assert.deepEqual(after.nodes.find(node => node.id === 'a11y')?.depends, ['test'])
  assert.deepEqual(after.nodes.find(node => node.id === 'regression')?.depends, ['a11y'])
  assert.equal(after.nodes.find(node => node.id === 'regression')?.state, 'En cola')
  assert.deepEqual(after.requests, [])
})

test('la URL sin coste permite pedir publicar, pero un rechazo conserva la vista previa', () => {
  const mission = { ...example, started: 1, mode: 'professional' as const }
  const decision = missionPlan(mission, 20000, {})
  assert.deepEqual(decision.requests.map(item => item.id), ['catalogo-domain'])
  const confirmed = missionPlan(mission, 20000, { 'catalogo-domain': 'Usar URL de prueba' })
  assert.equal(confirmed.nodes.at(-1)?.state, 'Necesita decisión')
  const rejected = missionPlan(mission, 20000, { 'catalogo-domain': 'Usar URL de prueba', 'catalogo-publish': 'Rechazar' })
  assert.equal(rejected.nodes.at(-1)?.state, 'Detenido')
})

test('el modo personal distingue el envío del formulario del pago', () => {
  const mission = { ...example, started: 1, mode: 'personal' as const }
  assert.deepEqual(missionPlan(mission, 7000, {}).requests.map(item => item.id), ['catalogo-register'])
  assert.deepEqual(missionPlan(mission, 7000, { 'catalogo-register': 'Rechazar' }).requests.map(item => item.id), ['catalogo-register'])
  assert.deepEqual(missionPlan(mission, 7000, { 'catalogo-register': 'Aprobar' }).requests.map(item => item.id), ['catalogo-register', 'catalogo-pay'])
})

test('la cuota Pro detiene la misión sin fallback y aplica Vertex solo si está autorizado', () => {
  const mission = { ...example, started: 1, mode: 'professional' as const, model: 'claude-pro' }
  const queued = missionPlan({ ...mission, routing: { exhausted: true, fallback: 'wait' } }, 20000, {})
  assert.equal(queued.version, 1)
  assert.equal(queued.waiting, true)
  assert.ok(queued.nodes.every(node => node.state === 'En cola'))
  const fallback = missionPlan({ ...mission, routing: { exhausted: true, fallback: 'gemini' } }, 20000, {})
  assert.equal(fallback.waiting, false)
  assert.equal(fallback.route.model, 'gemini')
})

test('quitar los permisos de preparación o lectura impide iniciar encargos con navegador', () => {
  assert.equal(permissionIssue('personal', defaultPermissions), '')
  assert.match(permissionIssue('professional', { browse: false, prepare: true }), /leer/)
  assert.match(permissionIssue('personal', { browse: true, prepare: false }), /preparar/)
  assert.equal(permissionIssue('standard', { browse: false, prepare: false }), '')
})
