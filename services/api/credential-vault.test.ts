import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Firestore } from '@google-cloud/firestore'
import { loadConfig } from './config.ts'
import { CredentialVault, createCredentialVault, credentialInput } from './credential-vault.ts'

test('el vault solo se habilita para el prefijo autorizado y usa la base y colección configuradas', t => {
  const base = { NEXO_ENTRYPOINT: 'callbacks', GOOGLE_CLOUD_PROJECT: 'test',
    NEXO_CREDENTIAL_KMS_RING: 'projects/test/locations/europe-west1/keyRings/nexo-agente-aprob-credentials' }
  const collections: string[][] = []
  t.mock.method(Firestore.prototype, 'collection', function (this: Firestore, name: string) {
    collections.push([this.databaseId, name])
    return {}
  })
  assert.ok(createCredentialVault(loadConfig({ ...base, NEXO_COLLECTION_PREFIX: 'agente_' })))
  const isolated = { ...base, NEXO_COLLECTION_PREFIX: 'agente_aprob_', NEXO_FIRESTORE_DATABASE: 'nexo-aprob' }
  assert.equal(createCredentialVault(loadConfig(isolated)), undefined)
  assert.equal(createCredentialVault(loadConfig({ ...isolated, NEXO_CREDENTIAL_COLLECTION_PREFIX: 'agente_other_' })), undefined)
  assert.ok(createCredentialVault(loadConfig({ ...isolated, NEXO_CREDENTIAL_COLLECTION_PREFIX: 'agente_aprob_' })))
  assert.deepEqual(collections, [['nexo', 'agente_nexo_user_credentials_v1'], ['nexo-aprob', 'agente_aprob_nexo_user_credentials_v1']])
})

test('el llavero cifra los valores y conserva únicamente metadatos en las respuestas', async () => {
  type Entries = Awaited<ReturnType<ConstructorParameters<typeof CredentialVault>[0]['read']>>
  const collection = new Map<string, Entries>()
  const vault = new CredentialVault({ async read(uid) { return collection.get(uid) ?? [] },
    async change(uid, change) { collection.set(uid, change(collection.get(uid) ?? [])) } }, {
    async wrap(uid, key) { return uid + ':' + key.toString('base64') },
    async unwrap(uid, value) { assert.ok(value.startsWith(uid + ':')); return Buffer.from(value.slice(uid.length + 1), 'base64') },
  })
  const origin = 'https://example.com'
  const values = { username: 'usuario-ficticio', password: 'valor-ficticio' }
  const entry = await vault.add('alice', credentialInput.parse({ ...values, origin: origin + '/', label: 'Prueba' }))
  assert.deepEqual(entry, { id: entry.id, origin, label: 'Prueba' })
  assert.deepEqual(await vault.list('alice'), [entry])
  assert.deepEqual(await vault.list('bob'), [])
  for (const value of Object.values(values)) assert.ok(!JSON.stringify(collection.get('alice')).includes(value))
  await assert.rejects(vault.use('bob', entry.id, origin), { status: 404 })
  await assert.rejects(vault.use('alice', entry.id, 'https://sub.example.com'), { status: 404 })
  assert.deepEqual(await vault.use('alice', entry.id, origin), values)
  await vault.edit('alice', entry.id, { label: 'Actualizada', password: 'otro-valor-ficticio' })
  assert.deepEqual(await vault.use('alice', entry.id, origin), { ...values, password: 'otro-valor-ficticio' })
  assert.equal((await vault.list('alice'))[0].label, 'Actualizada')
  await vault.delete('alice', entry.id)
  await assert.rejects(vault.use('alice', entry.id, origin), { status: 404 })
  for (const invalid of ['https://example.com/login', 'https://user:pass@example.com', 'https://example.com/?x=1', 'http://example.com'])
    assert.equal(credentialInput.safeParse({ ...values, label: 'Prueba', origin: invalid }).success, false)
})
