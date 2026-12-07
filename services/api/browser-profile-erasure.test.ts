import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { Firestore } from '@google-cloud/firestore'
import type { GoogleAuth } from 'google-auth-library'
import { Accounts } from './accounts.ts'
import { Audit } from './audit.ts'
import { eraseBrowserProfile } from './browser-profile-erasure.ts'
import { loadConfig } from './config.ts'
import { GcsSiteObjects } from './site-release.ts'
import { StorageQuota } from './storage-quota.ts'
import { UsageStore } from './usage.ts'
import { asUser } from './user-context.ts'
import { SettingsStore } from './user-settings.ts'

const uid = 'iap:synthetic.user'
const digest = createHash('sha256').update(uid).digest('hex')
const bucket = 'nexo-agente-browser-test'
const ring = 'projects/test/locations/europe-west1/keyRings/nexo-agente-browser'
const keyId = 'browser-0OzRAptHE9S3K9POkaBzruC24hBeRdExYHbBzCC47UA'
const versions = 'https://cloudkms.googleapis.com/v1/' + ring + '/cryptoKeys/' + keyId + '/cryptoKeyVersions'
const object = 'users/' + digest + '/browser/profile-v1.enc'
const frames = 'users/' + digest + '/browser/frames/'
const requester = (request: (opts: { url: string; method?: string }) => Promise<unknown>) =>
  ({ request }) as unknown as GoogleAuth
const missing = { response: { status: 404 } }

test('FULL acepta el keyring dedicado y no acepta nombres ajenos al navegador', () => {
  const env = { NEXO_ENTRYPOINT: 'callbacks', NEXO_BROWSER_BUCKET: 'nexo-agente-browser-test-aprob' }
  const isolated = ring + '-aprob'
  assert.equal(loadConfig({ ...env, NEXO_BROWSER_KMS_RING: isolated }).env.NEXO_BROWSER_KMS_RING, isolated)
  assert.throws(() => loadConfig({ ...env, NEXO_BROWSER_KMS_RING: ring.replace('browser', 'credentials') }), /bucket y el llavero/)
})

test('el borrado destruye las versiones KMS y elimina solo el perfil exacto y las capturas del UID', async () => {
  assert.equal(keyId.length, 51)
  assert.match(keyId, /^[a-zA-Z0-9_-]{1,63}$/)
  const kmsCalls: string[] = []
  const kms = requester(async ({ url, method }) => {
    kmsCalls.push(url)
    if (method === 'POST') return {}
    const v = (id: number, state: string) => ({ name: versions.split('/v1/')[1] + '/' + id, state })
    return { data: url.includes('pageToken=')
      ? { cryptoKeyVersions: [v(1, 'DESTROYED'), v(2, 'DISABLED')] }
      : { cryptoKeyVersions: [v(3, 'DESTROY_SCHEDULED'), v(4, 'ENABLED')], nextPageToken: 'next' } }
  })
  const removed: [string, string][] = []
  const frame = frames + 'session/capture.jpg'
  const storage = requester(async ({ url, method }) => {
    const target = new URL(url)
    assert.ok(target.pathname.startsWith('/storage/v1/b/' + bucket + '/o'))
    if (method === 'DELETE') {
      const name = decodeURIComponent(target.pathname.split('/').at(-1)!)
      assert.equal(target.searchParams.get('ifGenerationMatch'), target.searchParams.get('generation'))
      removed.push([name, target.searchParams.get('generation')!])
      if (removed.length === 2) throw missing
      return {}
    }
    assert.equal(target.searchParams.get('versions'), 'true')
    if (target.searchParams.get('prefix') === frames) {
      if (target.searchParams.get('pageToken') === 'frames-next')
        return { data: { items: [{ name: frame, generation: '3' }] } }
      return { data: { items: [{ name: frame, generation: '5' },
        { name: frames.replace(digest, 'b'.repeat(64)) + 'session/capture.jpg', generation: '4' },
        { name: frames.replace('frames/', 'frames-backup/') + 'session/capture.jpg', generation: '6' }],
        nextPageToken: 'frames-next' } }
    }
    assert.equal(target.searchParams.get('prefix'), object)
    return { data: { items: [{ name: object, generation: '2' }, { name: object, generation: '1' },
      { name: object + '.backup', generation: '7' }] } }
  })
  await eraseBrowserProfile(uid, bucket, ring, kms, new GcsSiteObjects(bucket, storage))
  assert.deepEqual(kmsCalls, [versions, versions + '/4:destroy', versions + '?pageToken=next', versions + '/2:destroy'])
  assert.deepEqual(removed, [[object, '2'], [object, '1'], [frame, '5'], [frame, '3']])
})

test('el borrado del perfil es idempotente si no hay recursos y reintentable si no tiene permisos', async () => {
  const notFound = requester(async () => { throw missing })
  await eraseBrowserProfile(uid, bucket, ring, notFound, new GcsSiteObjects(bucket, notFound))
  await assert.rejects(eraseBrowserProfile(uid, bucket, ring, requester(async () => { throw { response: { status: 403 } } }),
    { eraseObject: async () => assert.fail('No debe proseguir con un fallo KMS'),
      erasePrefix: async () => assert.fail('No debe proseguir con un fallo KMS') }), { status: 503 })
  await assert.rejects(eraseBrowserProfile(uid, bucket, ring, requester(async () => { throw { response: { status: 400 } } }),
    { eraseObject: async () => assert.fail('Un 400 no equivale a ausencia'),
      erasePrefix: async () => assert.fail('Un 400 no equivale a ausencia') }), { status: 503 })
  await assert.rejects(eraseBrowserProfile(uid, bucket, ring, notFound,
    { eraseObject: async () => {}, erasePrefix: async () => { throw { response: { status: 403 } } } }), { status: 503 })
})

test('el export de cuentas no consulta el perfil privado aunque esté configurado', async t => {
  const uid = 'identity:ana'
  const params = {
    NEXO_ENTRYPOINT: 'web', NEXO_AUTH_MODE: 'identity', NEXO_IDENTITY_API_KEY: 'test',
    NEXO_GOOGLE_CLIENT_ID: 'test', NEXO_PUBLIC_ORIGIN: 'https://test.example',
  }
  const local = loadConfig({ ...params, NEXO_STORE: 'memory' })
  const config = loadConfig({ ...params, NEXO_BROWSER_BUCKET: bucket, NEXO_BROWSER_KMS_RING: ring })
  assert.throws(() => loadConfig({ ...params, NEXO_BROWSER_BUCKET: bucket }), /bucket y el llavero/)
  const missionId = 'b'.repeat(64)
  const empty = { get: async () => ({ docs: [] }) }
  t.mock.method(Firestore.prototype, 'collection', (name: string) => ({
    where: () => name === 'nexo_missions_v1' ? { get: async () => ({
      docs: [{ id: missionId, data: () => ({ id: missionId, decisions: [] }) }],
    }) } : empty,
    doc: () => ({ get: async () => ({ get: () => undefined }), collection: () => empty }),
  }))
  const requested: string[] = []
  t.mock.method(GcsSiteObjects.prototype, 'listVersions', async (prefix: string) => { requested.push(prefix); return [] })
  t.mock.method(GcsSiteObjects.prototype, 'read', async () => assert.fail('No debe leer ningún perfil'))
  const accounts = new Accounts(config, new SettingsStore(local), new UsageStore(local), new StorageQuota(local), new Audit(local))
  const exported = await asUser({ uid, email: 'ana@example.org' }, () => accounts.export(uid))
  assert.deepEqual(requested, ['outputs/' + missionId + '/'])
  assert.doesNotMatch(JSON.stringify(exported), /profile-v1\.enc|keyRings|ciphertext/)
})
