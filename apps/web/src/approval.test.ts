import { test } from 'node:test'
import assert from 'node:assert/strict'
import { approvalDetails, canApproveConnectorAttention } from './brisa/approval.ts'
import type { AttentionItem } from '@nexo/contracts'
import type { Mission } from './mission-types'

const decision = { id: 'decision', stepId: 'entrega', version: 1, expiresAt: Date.now() + 60_000 }
function fixture(tool = 'draft'): Mission {
  return { id: 'mission', goal: 'Prepara mi informe', state: 'waiting', chat: [], events: [], steps: {}, decisions: [decision],
    plan: [{ version: 1, reason: 'Petición del usuario', nodes: [{ id: 'entrega', title: 'Preparar el informe',
      instruction: 'Redactar la comparación para el usuario.', tool, dependsOn: [], risks: ['irreversible'] }] }] }
}

test('la autorización corresponde a su versión, no a un paso nuevo con el mismo id', () => {
  const mission = fixture()
  mission.plan.push({ version: 2, reason: 'Corrección', nodes: [{ ...mission.plan[0].nodes[0], instruction: 'Otra acción distinta' }] })
  assert.equal(approvalDetails(mission, decision).node?.instruction, 'Redactar la comparación para el usuario.')
  assert.equal(approvalDetails(mission, decision).canApprove, true)
  assert.equal(approvalDetails(mission, { ...decision, version: 3 }).canApprove, false)
})

test('una acción externa desconocida o sin instrucción no puede aprobarse', () => {
  assert.equal(approvalDetails(fixture('send'), decision).canApprove, false)
  assert.equal(approvalDetails(fixture('browser'), decision).canApprove, false)
  const mission = fixture()
  mission.plan[0].nodes[0].instruction = ' '
  assert.equal(approvalDetails(mission, decision).canApprove, false)
})

test('la creación de rutina admite aprobación al mostrar el horario y la acción', () => {
  const mission = fixture('routine.create')
  mission.plan[0].nodes[0].instruction = 'Todos los lunes a las 9:00 (Madrid)\nRevisa el presupuesto.'
  const approval = approvalDetails(mission, decision)
  assert.equal(approval.canApprove, true)
  assert.equal(approval.internal, false)
  mission.plan[0].nodes[0].instruction = ''
  assert.equal(approvalDetails(mission, decision).canApprove, false)
})

test('activar una versión privada exige la huella aprobada y la compilación comprobada', () => {
  const mission = fixture('project-release')
  const releaseDecision = { ...decision, projectSha256: 'approved-html' }
  mission.projectBuild = { digest: 'build-A' }
  mission.projectPreview = { digest: 'build-A', sha256: 'approved-html' }
  assert.equal(approvalDetails(mission, releaseDecision).canApprove, true)
  mission.projectBuild.digest = 'build-B'
  assert.equal(approvalDetails(mission, releaseDecision).canApprove, false)
  mission.projectBuild.digest = 'build-A'
  assert.equal(approvalDetails(mission, { ...releaseDecision, projectSha256: 'other-html' }).canApprove, false)
  assert.equal(approvalDetails(mission, decision).canApprove, false)
})

const action = { verb: 'gmail.send', target: 'gmail', summary: 'Enviar el correo', risks: ['send' as const] }
const preview = { type: 'text' as const, content: '{"to":"ana@example.org","body":"Hola"}', editable: false as const }

test('la aprobación de conector legacy exige el paso vigente y el preview exacto', () => {
  const mission = fixture('connector')
  const item = { ...decision, connectorApproval: { action, preview } }
  assert.equal(approvalDetails(mission, item).canApprove, false)
  mission.steps[decision.stepId] = { state: 'waiting' }
  assert.equal(approvalDetails(mission, item).canApprove, true)
  assert.equal(approvalDetails(mission, { ...item, expiresAt: 0 }).canApprove, false)
  assert.equal(approvalDetails({ ...mission, readOnly: true }, item).canApprove, false)
  assert.equal(approvalDetails(mission, { ...item, choice: 'approve' }).canApprove, false)
  assert.equal(approvalDetails(fixture('browser'), item).canApprove, false)
  mission.plan.push({ ...mission.plan[0], version: 2 })
  assert.equal(approvalDetails(mission, item).canApprove, false)
})

test('Runner solo habilita decisiones de conector con preview inmutable y opciones explícitas', () => {
  const item: AttentionItem = { id: 'effect-gmail', missionId: 'mission', kind: 'approval', state: 'open',
    title: action.summary, createdAt: 1, action, preview, options: [
      { id: 'approve', label: 'Aprobar', style: 'primary' }, { id: 'reject', label: 'Rechazar', style: 'danger' },
    ] }
  assert.equal(canApproveConnectorAttention(item), true)
  assert.equal(canApproveConnectorAttention({ ...item, action: { ...action, verb: 'calendar.create', target: 'google_calendar' } }), true)
  assert.equal(canApproveConnectorAttention({ ...item, state: 'expired' }), false)
  assert.equal(canApproveConnectorAttention({ ...item, preview: { ...preview, editable: true } }), false)
  assert.equal(canApproveConnectorAttention({ ...item, preview: { ...preview, content: '[]' } }), false)
  assert.equal(canApproveConnectorAttention({ ...item, options: item.options.slice(0, 1) }), false)
})
