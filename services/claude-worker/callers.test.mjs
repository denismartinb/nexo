import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isWorkerCaller, workerCallers } from './callers.mjs'

test('la allowlist dedicada sustituye al llamante legacy sin ampliar los permisos por defecto', () => {
  const legacy = 'nexo-api@mov-dev19.iam.gserviceaccount.com'
  const api = 'nexo-agente-api@mov-dev19.iam.gserviceaccount.com'
  const callbacks = 'nexo-agente-callbacks@mov-dev19.iam.gserviceaccount.com'
  const identity = email => ({ email, email_verified: true })
  const fallback = workerCallers(undefined, legacy)
  assert.equal(isWorkerCaller(identity(legacy), fallback), true)
  assert.equal(isWorkerCaller(identity(api), fallback), false)
  const dedicated = workerCallers(api + ', ' + callbacks, legacy)
  assert.equal(isWorkerCaller(identity(api), dedicated), true)
  assert.equal(isWorkerCaller(identity(callbacks), dedicated), true)
  assert.equal(isWorkerCaller(identity(legacy), dedicated), false)
  assert.equal(isWorkerCaller({ email: api, email_verified: false }, dedicated), false)
  assert.throws(() => workerCallers('', legacy), /inválida/)
})
