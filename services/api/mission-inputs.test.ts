import assert from 'node:assert/strict'
import test from 'node:test'
import { missionInputs } from './mission-inputs.ts'
import { workspaceJob } from './workspace.ts'

test('los adjuntos validados llegan con sus bytes al contrato del pod sin ampliar su entorno', () => {
  const files = { 'src/App.jsx': 'export default null', 'test/app.test.js': 'import "node:test"' }
  const attachments = missionInputs.parse([{ name: 'datos.csv', data: Buffer.from('día,total').toString('base64') }])
  const spec = workspaceJob('test', 'image', files, attachments).spec.template.spec
  assert.deepEqual(spec.containers[0].env, [{ name: 'NEXO_PROJECT_INPUT', value: JSON.stringify({ files, attachments }) }])
  assert.equal(spec.automountServiceAccountToken, false)
  assert.equal(missionInputs.safeParse([{ ...attachments[0], name: '../datos.csv' }]).success, false)
  assert.equal(missionInputs.safeParse([{ ...attachments[0], data: 'AAAA!!!!' }]).success, false)
  assert.equal(missionInputs.safeParse([{ ...attachments[0], data: Buffer.alloc(70 * 1024 + 1).toString('base64') }]).success, false)
})
