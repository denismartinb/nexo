import assert from 'node:assert/strict'
import test from 'node:test'
import { asUser } from './user-context.ts'
import { loadConfig } from './config.ts'
import { SettingsStore, settingsInput } from './user-settings.ts'
import { webDocumentPolicy, generatedPreviewHeaders } from './web-policy.ts'
import { createHash } from 'node:crypto'
import { profileInitials } from './profile-photo.ts'

test('las iniciales prefieren el perfil, mantienen las tildes y tienen respaldo para IAP', async () => {
  assert.equal(profileInitials(' Ángela María Ñúñez ', 'other@example.org'), 'ÁÑ')
  assert.equal(profileInitials(undefined, 'ana.mora@example.org'), 'AM')
  assert.equal(profileInitials(), 'N')
  const store = new SettingsStore(loadConfig({ NEXO_STORE: 'memory', NEXO_LOCAL_OWNER: '1' }))
  await asUser({ uid: 'alice', email: 'ana.mora@example.org', name: 'Ana Mora' }, async () => {
    await store.finishOnboarding({ name: 'Luz García', timezone: 'Europe/Madrid' })
    assert.equal((await store.avatar()).initials, 'LG')
  })
})

test('la preferencia pertenece a la identidad verificada y no acepta otro uid ni un tema desconocido', async () => {
  const store = new SettingsStore(loadConfig({ NEXO_STORE: 'memory', NEXO_LOCAL_OWNER: '1' }))
  await assert.rejects(store.read(), /sesión verificada/)
  await asUser({ uid: 'alice', email: 'alice@example.org', name: 'Ana María' }, async () => {
    assert.deepEqual(await store.read(), { theme: 'system', firstName: 'Ana' })
    assert.deepEqual(await store.save({ theme: 'dark' }), { theme: 'dark', firstName: 'Ana' })
  })
  await asUser({ uid: 'bob', email: 'bob@example.org' }, async () => {
    assert.deepEqual(await store.read(), { theme: 'system' })
    await store.save({ theme: 'light' })
    assert.deepEqual(await store.save({ quality: 'maxima' }), { theme: 'light', quality: 'maxima' })
  })
  await asUser({ uid: 'alice', email: 'alice@example.org' }, async () => assert.deepEqual(await store.read(), { theme: 'dark' }))
  for (const input of [{ theme: 'sepia' }, { theme: 'dark', userId: 'bob' }, {}]) assert.equal(settingsInput.safeParse(input).success, false)
})

test('el proveedor y modelo Vertex se guardan por usuario sin perder la apariencia', async () => {
  const store = new SettingsStore(loadConfig({ NEXO_STORE: 'memory', NEXO_LOCAL_OWNER: '1' }))
  await asUser({ uid: 'alice', email: 'alice@example.org' }, async () => {
    await store.save({ theme: 'dark', provider: 'vertex', vertexModel: 'claude-opus-5-5' })
    await store.save({ provider: 'claude' })
    assert.deepEqual(await store.read(), { theme: 'dark', provider: 'claude', vertexModel: 'claude-opus-5-5' })
  })
  await asUser({ uid: 'bob', email: 'bob@example.org' }, async () => assert.deepEqual(await store.read(), { theme: 'system' }))
})

test('CSP autoriza el hash exacto del arranque y no permite inline en la app ni acceso a Nexo desde una vista generada', () => {
  const code = "document.documentElement.dataset.theme='dark'"
  const policy = webDocumentPolicy('<script id="theme">' + code + '</script><script src="/app.js"></script>')
  assert.ok(policy.includes("'sha256-" + createHash('sha256').update(code).digest('base64') + "'"))
  assert.equal(policy.split(';')[0].includes('unsafe-inline'), false)
  assert.equal(policy.split(';')[0].includes('unsafe-eval'), false)
  assert.ok(generatedPreviewHeaders['Content-Security-Policy'].includes('sandbox allow-scripts'))
  assert.equal(generatedPreviewHeaders['Content-Security-Policy'].includes('allow-same-origin'), false)
  assert.ok(generatedPreviewHeaders['Content-Security-Policy'].includes("connect-src 'none'"))
})
