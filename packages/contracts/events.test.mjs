import assert from 'node:assert/strict'
import test from 'node:test'
import { CONTRACT_VERSION, orbStateFor } from '@nexo/contracts'

test('el punto de entrada del paquete exporta la versión inicial del contrato', () => {
  assert.equal(CONTRACT_VERSION, 1)
})

test('el estado de la Z prioriza la composición, el trabajo y la atención en ese orden', () => {
  assert.equal(orbStateFor({ attentionOpen: 1, running: 1 }, true), 'listening')
  assert.equal(orbStateFor({ attentionOpen: 1, running: 1 }, false), 'work')
  assert.equal(orbStateFor({ attentionOpen: 1, running: 0 }, false), 'wait')
  assert.equal(orbStateFor({ attentionOpen: 0, running: 0 }, false), 'idle')
})
