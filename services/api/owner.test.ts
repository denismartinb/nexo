import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ClaudeWorker } from './claude.ts'
import { authConfiguration, localOwnerEnabled, Owner } from './owner.ts'
const ownerEmail = 'owner@example.org'

test('NEXO_LOCAL_OWNER solo habilita el titular en modo memoria fuera de producción', () => {
  assert.equal(localOwnerEnabled(undefined, 'development', 'memory'), false)
  assert.equal(localOwnerEnabled('1', 'development', 'memory'), true)
  assert.equal(localOwnerEnabled('1', 'test', 'memory'), true)
  assert.throws(() => localOwnerEnabled('1', 'production', 'memory'), /no está permitido en producción/)
  assert.throws(() => localOwnerEnabled('1', 'development', 'firestore'), /requiere NEXO_STORE=memory/)
  assert.throws(() => localOwnerEnabled('', 'production', 'firestore'), /no está permitido en producción/)
})

test('Claude requiere la aserción firmada de IAP y el titular exacto', async () => {
  const owner = new Owner('nexo-test', async (token, aud) => {
    assert.equal(aud, 'nexo-test')
    if (token === 'forged') throw Error('firma inválida')
    return { email: token === 'owner' ? ownerEmail : 'other@example.org', sub: '1234' }
  }, [ownerEmail])
  await owner.require('owner')
  await assert.rejects(owner.require('other'), { status: 403 })
  await assert.rejects(owner.require('forged'), { status: 403 })
  await assert.rejects(owner.require(), { status: 403 })
  await assert.rejects(new Owner().require('owner'), { status: 403 })
})

test('el payload inválido se rechaza antes de contactar al worker y no se devuelve', async () => {
  const worker = new ClaudeWorker(undefined, undefined, true)
  await assert.rejects(worker.submit({ attempt: '4e2c878b-4ebe-4b2f-83a4-b27338f6cf1a', code: 'invalid sentinel!' }),
    { status: 400, message: 'Código no válido.' })
})

test('el arranque exige autenticación explícita y una lista de admisión', () => {
  assert.throws(() => authConfiguration({}), /Configura NEXO_AUTH_MODE/)
  assert.throws(() => authConfiguration({ NEXO_STORE: 'memory', NEXO_MODEL: 'scripted' }), /Configura NEXO_AUTH_MODE/)
  assert.throws(() => authConfiguration({ NEXO_AUTH_MODE: 'iap', NEXO_OWNER_IAP_AUDIENCE: 'aud' }), /NEXO_ALLOWED_EMAILS/)
  assert.throws(() => authConfiguration({ NEXO_AUTH_MODE: 'local', NODE_ENV: 'production' }), /producción/)
  assert.deepEqual(authConfiguration({ NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory' }), { local: true, allowedEmails: [] })
  assert.deepEqual(authConfiguration({ NEXO_AUTH_MODE: 'iap', NEXO_OWNER_IAP_AUDIENCE: 'aud', NEXO_ALLOWED_EMAILS: ' A@example.org, b@example.org ' }).allowedEmails, ['a@example.org', 'b@example.org'])
})
