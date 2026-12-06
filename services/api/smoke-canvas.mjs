import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Firestore } from '@google-cloud/firestore'
import { GoogleAuth } from 'google-auth-library'
import { BrowserSessions } from '../browser-worker/browser.mjs'
import { Canvases, generateCanvas, htmlDigest, previewHtml } from './canvas.ts'
import { Vertex } from './model.ts'
import { GcsSiteObjects, releaseSite } from './site-release.ts'
import { FirestoreStore } from './store.ts'
import { firestoreCollectionName } from './firestore-collections.ts'

const project = 'mov-dev19'
const bucket = 'nexo-sites-mov-dev19'
const withGcs = process.argv.includes('--gcs')
const id = randomBytes(32).toString('hex')
const credentials = process.argv.includes('--credentials-stdin') ? JSON.parse(readFileSync(0, 'utf8')) : undefined
const client = () => new Firestore({ projectId: project, databaseId: process.env.NEXO_FIRESTORE_DATABASE || 'nexo', credentials, preferRest: true })
const store = new FirestoreStore(project, client())
const document = client().doc(firestoreCollectionName('missions') + '/' + id)
const canvases = new Canvases(store)
const model = new Vertex(project, new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform', credentials }))
const gcsAuth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/devstorage.read_write', credentials })
const browser = new BrowserSessions({ hosts: new Set() })
const fixture = { id, goal: '[Smoke] Guía ficticia para mantener una bicicleta.', requestHash: id, state: 'completed',
  createdAt: Date.now(), nextRunAt: null, attempts: 0, plan: [], steps: {}, decisions: [], chat: [], events: [] }
const keys = new Set()
let created = false

try {
  console.log('Misión temporal de smoke: ' + id)
  await document.create(fixture)
  created = true
  for (const [index, text] of ['Incluye una sección sobre frenos.', 'Incluye una sección sobre presión de neumáticos.'].entries()) {
    const content = await generateCanvas({ goal: fixture.goal + ' ' + text, steps: {} }, model.ask.bind(model), browser.inspect.bind(browser))
    const { revisions } = await canvases.save(id, content, 'Gemini', Date.now())
    assert.equal(revisions.at(-1).version, index + 1)
    assert.equal(revisions.at(-1).htmlDigest, htmlDigest(previewHtml(content)))
  }
  const { revisions } = await new Canvases(new FirestoreStore(project, client())).read(id)
  assert.notEqual(revisions[0].htmlDigest, revisions[1].htmlDigest)
  async function activate(version) {
    const { approvals } = await canvases.request(id, version)
    const approval = approvals.at(-1).id
    assert.equal((await canvases.resolve(id, approval, 'approve')).active, version)
    await assert.rejects(canvases.resolve(id, approval, 'approve'), { status: 409 })
  }
  await activate(2)
  await activate(1)
  const persisted = await new Canvases(new FirestoreStore(project, client())).read(id)
  assert.equal(persisted.active, 1)
  assert.deepEqual(persisted.revisions, revisions)
  console.log('Vertex + Chromium + Firestore: v1 y v2 verificadas; aprobación de v2, rollback a v1 y rechazo de repetición.')
  if (withGcs) {
    const gcs = new GcsSiteObjects(bucket, gcsAuth)
    const active = `sites/${id}/active.json`
    keys.add(active)
    for (const revision of revisions) keys.add(`sites/${id}/revisions/${revision.htmlDigest}.html`)
    let generation = '0'
    for (const version of [1, 2, 1]) {
      const sha256 = revisions[version - 1].htmlDigest
      const result = await releaseSite(true, { mission: id, version, bucket, sha256, previousGeneration: generation }, canvases, () => gcs)
      generation = result.generation
      const manifest = JSON.parse(await gcs.read(active))
      assert.equal(manifest.version, version)
      assert.equal(manifest.sha256, sha256)
      assert.equal(htmlDigest(await gcs.read(manifest.artifact)), sha256)
    }
    const res = await fetch('https://storage.googleapis.com/' + bucket + '/' + active, { signal: AbortSignal.timeout(10000) })
    assert.ok([401, 403].includes(res.status))
    console.log('GCS privado: v1 → v2 → v1; se verificaron los bytes de cada revisión y se denegó el acceso anónimo.')
  }
} finally {
  await Promise.all([
    created && document.delete(),
    ...Array.from(keys, async key => {
      try {
        await gcsAuth.request({ method: 'DELETE', url: 'https://storage.googleapis.com/storage/v1/b/' + bucket + '/o/' + encodeURIComponent(key),
          timeout: 15000, retry: false })
      } catch (error) {
        if (error?.response?.status !== 404) throw new Error('No se pudo limpiar el objeto de smoke ' + key)
      }
    }),
  ])
}
