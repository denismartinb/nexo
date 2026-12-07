import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { BrowserArtifacts } from './full-artifacts.mjs'

test('el proyecto del llavero evita buscar el proyecto de ADC externo y conserva la auth inyectada', async t => {
  const ring = 'projects/profile-project/locations/europe-west1/keyRings/browser-test'
  const { auth } = new BrowserArtifacts({ bucket: 'test', ring })
  const unexpected = () => assert.fail('No debe descubrir el proyecto.')
  for (const method of ['getProductionProjectId', 'getDefaultServiceProjectId', 'getGCEProjectId'])
    t.mock.method(auth, method, unexpected)
  const adc = t.mock.method(auth, '_tryGetApplicationCredentialsFromEnvironmentVariable', async () => {
    const client = auth._cacheClientFromJSON({
      type: 'external_account',
      audience: '//iam.googleapis.com/projects/123456789/locations/global/workloadIdentityPools/test/providers/test',
      subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
      token_url: 'https://sts.googleapis.com/v1/token',
      credential_source: { file: '/not-read-in-this-test' },
    }, {})
    t.mock.method(client, 'getProjectId', unexpected)
    t.mock.method(client.transporter, 'request', unexpected)
    return client
  })
  assert.equal(await auth.getClient(), auth.cachedCredential)
  assert.equal(await auth.getProjectId(), 'profile-project')
  assert.equal(adc.mock.callCount(), 1)
  const injected = { getClient: async () => assert.fail('No debe usarse al construir los artefactos.') }
  assert.equal(new BrowserArtifacts({ bucket: 'test', ring, auth: injected }).auth, injected)
  assert.throws(() => new BrowserArtifacts({ bucket: 'test', ring: 'projects//locations/global/keyRings/test' }),
    /Llavero KMS sin proyecto válido/)
})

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
    auth: { getClient: async () => ({ getAccessToken: async () => {}, request }) } })
  for (const user of ['one', 'two']) {
    const state = { cookies: [{ name: 'session', value: 'fixture-auth-cookie' }], origins: [] }
    const artifacts = create()
    assert.equal(await artifacts.load(user), undefined)
    await artifacts.save(user, state)
    assert.deepEqual(await create().load(user), state)
  }
  assert.equal(objects.size, 2)
  assert.equal(keyNames.size, 2)
  assert.ok([...keyNames].every(path => /^browser-[a-zA-Z0-9_-]{43}$/.test(path.split('/').at(-1))))
  assert.deepEqual([...objects.keys()], ['one', 'two'].map(user =>
    'users/' + createHash('sha256').update(user).digest('hex') + '/browser/profile-v1.enc'))
  assert.ok([...objects.values()].every(data => !data.includes('fixture-auth-cookie')))
})

for (const erased of ['DESTROY_SCHEDULED', 'DESTROYED', 'DISABLED']) {
  test('guardar tras perder la primaria KMS: ' + erased, async () => {
    const user = 'iap:synthetic.user'
    const uidHash = createHash('sha256').update(user).digest('hex')
    const ring = 'projects/test/locations/global/keyRings/test'
    const keyId = 'browser-0OzRAptHE9S3K9POkaBzruC24hBeRdExYHbBzCC47UA'
    assert.equal(keyId.length, 51)
    assert.match(keyId, /^[a-zA-Z0-9_-]{1,63}$/)
    const key = ring + '/cryptoKeys/' + keyId
    const versions = new Map([[1, 'ENABLED']])
    const calls = []
    let primary = 1, stored, generation = 0
    const request = async ({ url, method, data }) => {
      const target = new URL(url)
      if (target.hostname === 'cloudkms.googleapis.com') {
        const resource = target.pathname.slice('/v1/'.length)
        calls.push(resource)
        if (resource === key + ':encrypt') {
          if (versions.get(primary) !== 'ENABLED')
            throw { response: { status: 400, data: { error: { status: 'FAILED_PRECONDITION' } } } }
          return { data: { ciphertext: primary + ':' + data.plaintext } }
        }
        if (resource === key + ':decrypt') {
          const [version, plaintext] = data.ciphertext.split(':')
          if (versions.get(Number(version)) !== 'ENABLED') throw { response: { status: 400 } }
          return { data: { plaintext } }
        }
        if (resource === key && !method) return { data: { primary: { state: versions.get(primary) } } }
        if (resource === key + '/cryptoKeyVersions' && method === 'POST') {
          assert.deepEqual(data, {})
          versions.set(2, 'ENABLED')
          return { data: { name: key + '/cryptoKeyVersions/2' } }
        }
        if (resource === key + ':updatePrimaryVersion' && method === 'POST') {
          assert.deepEqual(data, { cryptoKeyVersionId: '2' })
          primary = 2
          return { data: {} }
        }
        assert.fail('Operación KMS inesperada: ' + resource)
      }
      if (method === 'POST') {
        assert.equal(target.searchParams.get('name'), 'users/' + uidHash + '/browser/profile-v1.enc')
        assert.equal(target.searchParams.get('ifGenerationMatch'), stored ? String(generation) : '0')
        stored = data
        return { data: { generation: String(++generation) } }
      }
      if (!stored) throw { response: { status: 404 } }
      return { headers: new Headers({ 'x-goog-generation': String(generation) }), data: JSON.parse(stored) }
    }
    const create = () => new BrowserArtifacts({ bucket: 'test', ring,
      auth: { getClient: async () => ({ getAccessToken: async () => {}, request }) } })
    const previous = create()
    await previous.load(user)
    await previous.save(user, { origins: [], cookies: [{ name: 'old', value: 'fixture' }] })
    const oldEnvelope = stored
    versions.set(1, erased)
    stored = undefined
    const current = create()
    assert.equal(await current.load(user), undefined)
    const state = { origins: [], cookies: [{ name: 'new', value: 'fixture' }] }
    if (erased === 'DISABLED') {
      await assert.rejects(current.save(user, state), { status: 400 })
      assert.deepEqual(calls, [key + ':encrypt', key + ':encrypt', key])
      return
    }
    await assert.rejects(previous.save(user, { origins: [], cookies: [] }), { status: 400 })
    assert.equal(versions.size, 1)
    await current.save(user, state)
    assert.deepEqual(await create().load(user), state)
    assert.equal(primary, 2)
    assert.equal(versions.get(1), erased)
    stored = oldEnvelope
    await assert.rejects(create().load(user), { status: 400 })
    assert.deepEqual(calls, [key + ':encrypt', key + ':encrypt', key + ':encrypt', key, key + '/cryptoKeyVersions',
      key + ':updatePrimaryVersion', key + ':encrypt', key + ':decrypt', key + ':decrypt'])
  })
}
