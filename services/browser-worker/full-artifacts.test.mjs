import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BrowserArtifacts } from './full-artifacts.mjs'

test('los perfiles salen del proceso como sobres cifrados y cada usuario tiene su propia clave KMS', async () => {
  const keys = new Map(), objects = new Map(), keyNames = new Set()
  const request = async options => {
    const url = new URL(options.url)
    if (url.hostname === 'cloudkms.googleapis.com') {
      const key = url.pathname.split(':')[0]
      keyNames.add(key)
      if (url.pathname.endsWith(':encrypt')) {
        const ciphertext = 'wrapped-key:' + key
        keys.set(ciphertext, options.data.plaintext)
        return { data: { ciphertext } }
      }
      const plaintext = keys.get(options.data.ciphertext)
      assert.equal(options.data.ciphertext, 'wrapped-key:' + key)
      return { data: { plaintext } }
    }
    if (options.method === 'POST') {
      const object = url.searchParams.get('name')
      const generation = objects.has(object) ? '1' : '0'
      assert.equal(url.searchParams.get('ifGenerationMatch'), generation)
      objects.set(object, options.data)
      return { data: { generation: '1' } }
    }
    const stored = objects.get(decodeURIComponent(url.pathname.split('/').at(-1)))
    if (!stored) throw { response: { status: 404 } }
    return { headers: new Headers({ 'x-goog-generation': '1' }), data: JSON.parse(stored) }
  }
  const create = () => new BrowserArtifacts({ bucket: 'test', ring: 'projects/test/locations/global/keyRings/test',
    auth: { getClient: async () => ({ request }) } })
  for (const user of ['one', 'two']) {
    const state = { cookies: [{ name: 'session', value: 'fixture-auth-cookie' }], origins: [] }
    const artifacts = create()
    assert.equal(await artifacts.load(user), undefined)
    await artifacts.save(user, state)
    assert.deepEqual(await create().load(user), state)
  }
  assert.equal(objects.size, 2)
  assert.equal(keyNames.size, 2)
  assert.ok([...objects.values()].every(data => !data.includes('fixture-auth-cookie')))
})
