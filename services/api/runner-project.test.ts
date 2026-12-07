import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import type { Firestore } from '@google-cloud/firestore'
import { projectStorage } from '../projects/backend.mjs'
import { GcsObjects } from '../projects/gcs.mjs'

test('checkout usa el usuario y prefijo propios y restaura los bytes de la versión vigente', async t => {
  const source = Buffer.from('export const title = "Estudio original"')
  const hash = createHash('sha256').update(source).digest('hex')
  const key = 'agente_e2e_users/owner/projects/architecture'
  const docs: Record<string, object> = {
    [key]: { latest: 2 },
    [key + '/versions/2']: { version: 2, ready: true, sourceFiles: { 'src/title.ts': hash } },
  }
  const paths: string[] = []
  const firestore = { doc: (path: string) => ({ get: async () => {
    paths.push(path)
    return { data: () => docs[path] }
  } }) } as unknown as Firestore
  const read = t.mock.method(GcsObjects.prototype, 'read', async (path: string) => {
    assert.equal(path, 'users/owner/projects/architecture/v2/source/src/title.ts')
    return source
  })
  const storage = projectStorage({ NEXO_COLLECTION_PREFIX: 'agente_e2e_', NEXO_RUNNER_ARTIFACT_BUCKET: 'staging',
    NEXO_PROJECT_BUILDS_BUCKET: 'builds' }, firestore)
  const files: { path: string; bytes: Buffer }[] = []
  assert.equal(await storage.checkout('owner', 'architecture', undefined, async (path, bytes) => {
    files.push({ path, bytes })
  }), 2)
  assert.deepEqual(files, [{ path: 'src/title.ts', bytes: source }])
  assert.ok(paths.every(path => path.startsWith(key)))
  const count = read.mock.calls.length
  assert.equal(await storage.checkout('other-owner', 'architecture', undefined, async () => assert.fail('Escritura ajena')), undefined)
  assert.equal(read.mock.calls.length, count)
  delete docs[key + '/versions/2']
  await assert.rejects(storage.checkout('owner', 'architecture', undefined, async () => assert.fail('Versión ausente')), { status: 404 })
  docs[key + '/versions/2'] = { version: 2, ready: true, sourceFiles: { 'src/title.ts': '0'.repeat(64) } }
  await assert.rejects(storage.checkout('owner', 'architecture', undefined, async () => assert.fail('Fuentes alteradas')), { status: 502 })
})
