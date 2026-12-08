import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allowedEntrypoint, requiresWebOwner } from './entrypoint.ts'

test('la entrada IAM sirve únicamente callbacks y webhooks firmados', () => {
  for (const path of ['/internal/tick', '/internal/mission', '/internal/notifications/sweep', '/internal/sites/serve', '/internal/runner/project', '/internal/automation/tick', '/internal/automation/pubsub', '/internal/automation/task', '/hooks/v1/id', '/internal/routines/fire', '/internal/routines/sweep', '/hooks/id']) {
    assert.equal(allowedEntrypoint('callbacks', path), true)
    assert.equal(allowedEntrypoint('web', path), false)
    assert.equal(allowedEntrypoint('migration', path), true)
  }
  for (const path of ['/', '/v1/claude/code', '/v1/missions', '/internal/claude/health', '/internal/automation/task/arbitrary']) {
    assert.equal(allowedEntrypoint('callbacks', path), false)
  }
  assert.equal(allowedEntrypoint('misconfigured', '/v1/health'), false)
})

test('la web exige al titular sin cambiar la autenticación IAM de los callbacks', () => {
  assert.equal(requiresWebOwner('web'), true)
  assert.equal(requiresWebOwner('callbacks'), false)
  assert.equal(requiresWebOwner('migration'), false)
})

test('las herramientas de artefactos solo admiten POST en la entrada interna', () => {
  const path = '/internal/runner/artifact-tool'
  assert.equal(allowedEntrypoint('callbacks', path, 'POST'), true)
  assert.equal(allowedEntrypoint('callbacks', path, 'GET'), false)
  assert.equal(allowedEntrypoint('web', path, 'POST'), false)
})

test('P09: la lectura con JavaScript del agente solo admite POST en callbacks', () => {
  assert.equal(allowedEntrypoint('callbacks', '/internal/runner/read', 'POST'), true)
  assert.equal(allowedEntrypoint('web', '/internal/runner/read', 'POST'), false)
})

test('la creación de rutinas del agente solo admite POST en callbacks', () => {
  const path = '/internal/runner/routine'
  assert.equal(allowedEntrypoint('callbacks', path, 'POST'), true)
  assert.equal(allowedEntrypoint('callbacks', path, 'GET'), false)
  assert.equal(allowedEntrypoint('web', path, 'POST'), false)
})
