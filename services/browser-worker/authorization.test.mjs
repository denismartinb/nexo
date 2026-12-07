import assert from 'node:assert/strict'
import { test } from 'node:test'
import { OAuth2Client } from 'google-auth-library'
import { signBrowserDelegation } from '../api/browser-delegation.ts'
import { authorizedActor, isolatedLegacyActor, verifiedBrowserCaller } from './authorization.mjs'

test('el worker aislado no autoriza sin token ni con identidades sin separar', async () => {
  await assert.rejects(verifiedBrowserCaller(undefined, { web: 'web', callbacks: 'callbacks' }), { status: 401 })
  await assert.rejects(verifiedBrowserCaller(undefined, { web: 'same', callbacks: 'same' }), { status: 503 })
})

test('la audiencia FULL dedicada no admite tokens de la audiencia compartida', async t => {
  const shared = 'nexo-agente-browser-worker'
  const dedicated = shared + '-aprob'
  t.mock.method(OAuth2Client.prototype, 'verifyIdToken', async ({ idToken, audience }) => {
    if (audience !== idToken) throw new Error('Audiencia incorrecta')
    return { getPayload: () => ({ email_verified: true, email: 'web' }) }
  })
  const identities = { web: 'web', callbacks: 'callbacks' }
  assert.equal(await verifiedBrowserCaller('Bearer ' + shared, identities), 'web')
  assert.equal(await verifiedBrowserCaller('Bearer ' + dedicated, identities, dedicated), 'web')
  await assert.rejects(verifiedBrowserCaller('Bearer ' + shared, identities, dedicated), { status: 401 })
})

test('legacy aislado acepta al agente de API y callbacks y exige delegación web para el usuario', () => {
  const context = { web: 'web', callbacks: 'callbacks', key: 'clave local de prueba con 32 caracteres',
    session: 'session-1', now: 1000 }
  const action = { kind: 'fill', index: 0, value: 'ficticio', revision: 2 }
  for (const caller of [context.web, context.callbacks])
    assert.equal(isolatedLegacyActor({ ...context, caller }, { action }), 'agent')
  assert.throws(() => isolatedLegacyActor({ ...context, caller: 'nexo-api' }, { action }), { status: 403 })
  assert.throws(() => isolatedLegacyActor({ ...context, caller: 'web' }, { actor: 'user', action }), { status: 400 })
  assert.throws(() => isolatedLegacyActor({ ...context, caller: 'web' }, { action: { ...action, actor: 'user' } }), { status: 400 })
  const decision = { kind: 'decision', id: 'decision-1', choice: 'approve', revision: 2 }
  const delegation = signBrowserDelegation(context.key, context.session, 'alice', decision, context.now)
  assert.throws(() => isolatedLegacyActor({ ...context, caller: 'web' }, { action: decision }), { status: 403 })
  assert.throws(() => isolatedLegacyActor({ ...context, caller: 'callbacks' }, { action: decision, delegation }), { status: 403 })
  assert.equal(isolatedLegacyActor({ ...context, caller: 'web' }, { action: decision, delegation }), 'user')
  assert.throws(() => isolatedLegacyActor({ ...context, caller: 'web' }, { action: { ...decision, choice: 'reject' }, delegation }), { status: 403 })
})

test('el worker aislado solo acepta decisiones delegadas por la identidad web y para la sesión exacta', () => {
  const context = { caller: 'web', web: 'web', callbacks: 'callbacks',
    key: 'clave local de prueba con 32 caracteres', session: 'session-1', now: 1000,
    action: { revision: 2, kind: 'decision', id: 'decision-1', choice: 'approve' } }
  const delegation = signBrowserDelegation(context.key, context.session, 'alice', context.action, context.now)
  assert.equal(authorizedActor({ ...context, delegation }), 'user')
  assert.throws(() => authorizedActor({ ...context, actor: 'user' }), { status: 403 })
  assert.throws(() => authorizedActor({ ...context, caller: 'callbacks', delegation }), { status: 403 })
  assert.throws(() => authorizedActor({ ...context, session: 'session-2', delegation }), { status: 403 })
  assert.throws(() => authorizedActor({ ...context, action: { ...context.action, revision: 3 }, delegation }), { status: 403 })
  assert.throws(() => authorizedActor({ ...context, now: delegation.expires, delegation }), { status: 403 })
  const read = { ...context, caller: 'callbacks', action: { kind: 'finish', revision: 2 } }
  assert.equal(authorizedActor(read), 'agent')
  assert.throws(() => authorizedActor({ ...read, caller: 'other' }), { status: 403 })
})
