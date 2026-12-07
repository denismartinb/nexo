import assert from 'node:assert/strict'
import test from 'node:test'
import { asUser } from './user-context.ts'
import { loadConfig } from './config.ts'
import { SettingsStore, settingsInput } from './user-settings.ts'
import { webDocumentPolicy, generatedPreviewHeaders } from './web-policy.ts'
import { createHash } from 'node:crypto'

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
  })
  await asUser({ uid: 'alice', email: 'alice@example.org' }, async () => assert.deepEqual(await store.read(), { theme: 'dark' }))
  for (const input of [{ theme: 'sepia' }, { theme: 'dark', userId: 'bob' }, {}]) assert.equal(settingsInput.safeParse(input).success, false)
})

test('cada UID conserva su propia elección de modelo sin modificar el tema', async () => {
  const store = new SettingsStore(loadConfig({ NEXO_STORE: 'memory', NEXO_LOCAL_OWNER: '1' }))
  const defaultModel = 'claude-opus-5-5'
  const alice = { uid: 'alice', email: 'alice@example.org' }
  await asUser(alice, async () => {
    await store.save({ theme: 'dark' })
    await store.saveModel({ provider: 'claude', vertexModel: 'gemini-2.5-pro' })
    assert.deepEqual(await store.read(), { theme: 'dark' })
  })
  await asUser({ uid: 'bob', email: 'bob@example.org' }, async () => {
    assert.deepEqual(await store.readModel(defaultModel), { provider: 'vertex', vertexModel: defaultModel })
  })
  await asUser(alice, async () => {
    assert.deepEqual(await store.readModel(defaultModel), { provider: 'claude', vertexModel: 'gemini-2.5-pro' })
  })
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
