import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CredentialVault, credentialInput } from './credential-vault.ts'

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
