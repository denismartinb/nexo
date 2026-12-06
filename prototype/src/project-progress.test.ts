import assert from 'node:assert/strict'
import test from 'node:test'
import { projectStageLabels, projectStatus } from './project-progress.ts'

test('identifica revisión y etapa actual sin confundir la versión con el plan', () => {
  const progress = { version: 2, stage: 'build', attempt: 3 } as const
  assert.equal(projectStatus('running', 'En marcha', progress), 'En ejecución · v2')
  assert.equal(projectStatus('waiting', 'En espera', progress), 'En espera · v2')
  assert.equal(projectStatus('running', 'En marcha'), 'En marcha')
  assert.deepEqual(projectStageLabels(progress).filter(item => item.current), [
    { stage: 'build', label: 'Build/test · intento 3', current: true },
  ])
  assert.equal(projectStageLabels({ ...progress, stage: 'done' }).some(item => item.current), false)
})
