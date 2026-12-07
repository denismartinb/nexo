import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { firestoreProjectEvents } from '../projects/events.mjs'
import { privatePreview, previewTokens, projectsApi, publicSites } from '../projects/http.mjs'
import { FirestoreProjects, Projects, RunnerUploads } from '../projects/projects.mjs'
import { Publications, SiteForms, verifyCaptcha } from '../projects/publication.mjs'
import { publicationAsk, restoreProject, uploadProject, verifyAndUploadProject } from '../projects/runner.ts'
import { LocalRunnerWorkspace } from '../runner/workspace.ts'
import { artifactDigest } from '../runner/transfer.ts'

const appOrigin = 'https://app.example.net'
const previewOrigin = 'https://private.example.org'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC', 'base64')

class TestDb {
  data = new Map()
  async get(key) { return structuredClone(this.data.get(key)) }
  async list(key) {
    return Array.from(this.data).filter(([path]) => path.startsWith(key + '/') && !path.slice(key.length + 1).includes('/'))
      .map(([, value]) => structuredClone(value))
  }
  async transaction(work) {
    const writes = new Map()
    const result = await work({ get: key => this.get(key), set: (key, value) => writes.set(key, structuredClone(value)) })
    for (const entry of writes) this.data.set(...entry)
    return result
  }
}

class TestObjects {
  data = new Map()
  constructor(bucket) { this.bucket = bucket }
  async put(name, bytes) {
    if (this.data.has(name)) assert.deepEqual(bytes, this.data.get(name))
    else this.data.set(name, Buffer.from(bytes))
  }
  async read(name) { return this.data.get(name) }
  async *list(prefix) {
    for (const [name, bytes] of this.data) if (name.startsWith(prefix)) yield { name, size: bytes.length, generation: '1' }
  }
  async remove(prefix) { for await (const item of this.list(prefix)) this.data.delete(item.name) }
}

async function fixture(sitesDomain = 'sites.example.org') {
  const db = new TestDb()
  const objects = new TestObjects('nexo-builds')
  const raw = new TestObjects('runner-uploads')
  const publicObjects = new TestObjects('nexo-sites')
  let at = 10_000
  const now = () => at
  const events = firestoreProjectEvents(db, now)
  const projects = new Projects({ db, objects, uploads: new RunnerUploads({ objects: raw,
    allowedPrefix: ({ uid, missionId }) => `uploads/${uid}/${missionId}/` }), now,
    appendArtifact: events.appendArtifact, digestDelivery: artifactDigest })
  const purges = []
  const publications = new Publications({ projects, publicObjects, sitesDomain,
    ask: publicationAsk(events.appendAttention), purge: slug => { purges.push(slug) }, now })
  const tokens = previewTokens({ secret: 'test-only-signing-key-at-least-32-bytes', now })
  const authenticate = request => ({ uid: request.headers.get('X-Test-Uid'), canModerate: request.headers.get('X-Test-Uid') === 'moderator' })
  const api = projectsApi({ projects, publications, tokens, authenticate, appOrigin, previewOrigin })
  const preview = privatePreview({ projects, tokens, appOrigin })
  const notifications = []
  const forms = new SiteForms({ db, publications, captcha: ({ token }) => token.startsWith('valid'),
    notify: value => { notifications.push(value) }, clientKey: () => 'client', now })
  const site = publicSites({ publications, forms })
  const request = (url, { method = 'GET', uid = 'ana', body, origin = appOrigin } = {}) => api(new Request(appOrigin + url, {
    method, headers: { 'X-Test-Uid': uid, Origin: origin, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }))
  const siteRequest = (path, body) => site(new Request('https://estudio.' + sitesDomain + path,
    body ? { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : undefined))
  const scope = { uid: 'ana', projectId: 'estudio', missionId: 'm1' }
  for (const mission of ['m1', 'm2']) await db.transaction(tx => tx.set('users/ana/missions/' + mission, { eventSeq: 0 }))
  await projects.create('ana', { id: 'estudio', title: 'Estudio' })
  const upload = async (missionId, artifactId, html, launchSeq, manifest = 'matching') => {
    const prefix = `uploads/ana/${missionId}/${artifactId}`
    const files = new Map([
      ['dist/index.html', Buffer.from(html)], ['dist/assets/main.js', Buffer.from('document.body.textContent += "!"')],
      ['source/src/main.js', Buffer.from(html)], ['screenshot.png', png],
    ])
    for (const [name, bytes] of files) await raw.put(prefix + '/' + name, bytes)
    const workspace = { async uploadArtifact(dir, meta) {
      assert.equal(dir, 'delivery')
      assert.deepEqual(meta, { kind: 'web', title: 'Estudio' })
      return { uri: 'gs://runner-uploads/' + prefix, artifactId }
    } }
    return uploadProject(workspace, projects, { ...scope, missionId, launchSeq,
      manifestDigest: manifest === 'matching' ? artifactDigest(files) : manifest ?? undefined }, 'delivery', 'Estudio')
  }
  return { db, projects, publications, objects, publicObjects, purges, request, preview, siteRequest, upload, scope,
    notifications, advance: ms => { at += ms } }
}

test('solo el lanzamiento vigente puede registrar versiones y eventos del proyecto', async () => {
  const f = await fixture()
  const root = 'users/ana/missions/m1'
  await f.db.transaction(tx => tx.set(root, { eventSeq: 0, launchSeq: 2, state: 'running' }))
  await assert.rejects(f.upload('m1', 'old', '<h1>Obsoleto</h1>', 1), { status: 409 })
  const first = await f.upload('m1', 'current', '<h1>Uno</h1>', 2)
  assert.deepEqual(await f.upload('m1', 'current', '<h1>Uno</h1>', 2), first)
  await f.upload('m1', 'next', '<h1>Dos</h1>', 2)
  assert.equal((await f.db.get(root + '/events/0000000000000001')).type, 'artifact.created')
  assert.equal((await f.db.get(root + '/events/0000000000000002')).type, 'artifact.updated')
  assert.equal((await f.db.get(root)).eventSeq, 2)
})

test('un sitio run.app conserva consentimiento, assets, formulario, versiones y rollback sin dominio propio', async () => {
  const f = await fixture(null)
  const sitesOrigin = 'https://sites-dev19.a.run.app'
  const publications = new Publications({ projects: f.projects, publicObjects: f.publicObjects, sitesOrigin })
  const notices = []
  const handler = publicSites({ publications, forms: new SiteForms({ db: f.db, publications,
    captcha: ({ token }) => token === 'valid-site-token', clientKey: () => 'test-client',
    notify: item => { notices.push(item) } }) })
  const get = path => handler(new Request(sitesOrigin + path))
  const publish = async (version, action = 'publish') => {
    const receipt = await publications.propose({ uid: 'ana', id: 'estudio', slug: 'estudio', version, action })
    assert.equal(receipt.url, sitesOrigin + '/sites/estudio/')
    await assert.rejects(publications.publish('ana', 'estudio', receipt), { status: 409 })
    await publications.approve('ana', 'estudio', receipt)
    await publications.publish('ana', 'estudio', receipt)
  }
  await f.upload('m1', 'site-v1', 'Primera')
  await publish(1)
  assert.equal((await get('/sites/estudio')).status, 308)
  assert.equal((await get('/sites/estudio')).headers.get('Location'), '/sites/estudio/')
  assert.equal(await (await get('/sites/estudio/')).text(), 'Primera')
  assert.equal(await (await get('/sites/estudio/assets/main.js')).text(), 'document.body.textContent += "!"')
  assert.equal((await get('/sites/otro/')).status, 404)
  assert.equal((await handler(new Request('https://untrusted.example/sites/estudio/'))).status, 404)
  assert.equal((await get('/users/ana/projects/estudio/')).status, 404)
  const submit = await handler(new Request(sitesOrigin + '/sites/estudio/forms/contacto', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'valid-site-token', fields: { nombre: 'Prueba' } }),
  }))
  assert.equal(submit.status, 202)
  assert.equal(notices.length, 1)
  await f.upload('m2', 'site-v2', 'Segunda')
  await publish(2)
  assert.equal(await (await get('/sites/estudio/')).text(), 'Segunda')
  await publish(1, 'rollback')
  assert.equal(await (await get('/sites/estudio/')).text(), 'Primera')
})

test('el namespace de Firestore aísla también sitios, formularios y recibos; un origen público no puede tener ruta ni credenciales', () => {
  const db = new FirestoreProjects({}, 'agente_canary_users')
  assert.equal(db.path('nexo_sites_v1/estudio/formSubmissions/one'), 'agente_canary_nexo_sites_v1/estudio/formSubmissions/one')
  assert.equal(db.path('users/ana/projects/one/publicationRequests/id'), 'agente_canary_users/ana/projects/one/publicationRequests/id')
  assert.equal(new FirestoreProjects({}).path('nexo_sites_v1/site'), 'nexo_sites_v1/site')
  for (const sitesOrigin of ['http://sites.example', 'https://a:b@sites.example', 'https://sites.example/', 'https://sites.example/path', 'https://sites.example?query']) {
    assert.throws(() => new Publications({ projects: { db }, sitesOrigin }))
  }
})

test('proyectos y eventos conservan el UID IAP como un único segmento de la clave', async () => {
  const f = await fixture()
  const uid = 'accounts.google.com:100000000000000000001'
  const root = 'users/' + uid + '/missions/m1'
  await f.db.transaction(tx => tx.set(root, { eventSeq: 0, launchSeq: 1, state: 'running' }))
  await f.projects.create(uid, { id: 'estudio', title: 'Estudio', missionId: 'm1', launchSeq: 1 })
  assert.equal((await f.projects.list(uid))[0].id, 'estudio')
  assert.equal((await f.db.get('users/' + uid + '/projects/estudio')).uid, uid)
  const events = firestoreProjectEvents(f.db)
  const item = { id: 'approval', missionId: 'm1' }
  await events.appendAttention(uid, item)
  assert.deepEqual(await f.db.get(root + '/attention/approval'), item)
  for (const invalid of ['', 'owner/path', '.', '..', 'x'.repeat(129)]) {
    await assert.rejects(f.projects.list(invalid), { status: 400 })
    await assert.rejects(events.appendAttention(invalid, item), { status: 400 })
  }
})

test('RunnerWorkspace receipt imports immutable builds, restores source in another mission and emits real event shapes', async () => {
  const f = await fixture()
  const first = await f.upload('m1', 'build1', '<h1>Uno</h1>')
  assert.deepEqual(await f.upload('m1', 'build1', '<h1>Uno</h1>'), first)
  const restored = new Map()
  assert.equal(await restoreProject({ async writeFile(name, data) { restored.set(name, data.toString()) } },
    f.projects, { ...f.scope, missionId: 'm2' }), 1)
  assert.equal(restored.get('./src/main.js'), '<h1>Uno</h1>')
  const second = await f.upload('m2', 'build2', '<h1>Dos</h1>')
  assert.equal(second.version, 2)
  assert.equal((await f.db.get('users/ana/missions/m1/events/0000000000000001')).type, 'artifact.created')
  assert.equal(await f.db.get('users/ana/missions/m1/events/0000000000000002'), undefined)
  assert.deepEqual(await f.db.get('users/ana/missions/m2/events/0000000000000001'), {
    type: 'artifact.updated', seq: 1, at: 10_000, missionId: 'm2', artifact: second,
  })
  assert.equal((await f.objects.read('users/ana/projects/estudio/v1/dist/index.html')).toString(), '<h1>Uno</h1>')
  const detail = await (await f.request('/v1/projects/estudio')).json()
  assert.deepEqual(detail.versions.map(item => item.version), [2, 1])
  assert.equal((await f.request('/v1/projects/estudio', { uid: 'otro' })).status, 404)
  assert.deepEqual(await (await f.request('/v1/projects', { uid: 'otro' })).json(), [])
  const zip = await f.request(first.href + '/source.zip')
  assert.match(zip.headers.get('Content-Disposition'), /estudio-v1\.zip/)
  const bytes = Buffer.from(await zip.arrayBuffer())
  assert.equal(bytes.readUInt32LE(), 0x04034b50)
  assert.equal(bytes.readUInt32LE(bytes.length - 22), 0x06054b50)
  await assert.rejects(f.projects.ingest({ ...f.scope, uri: 'gs://runner-uploads/uploads/otra/m1/build1', artifactId: 'build1' }), { status: 403 })
})

test('F3 verifier final upload contains verified dist, filtered source and screenshot, even at workspace root', async t => {
  const root = await mkdtemp(join(tmpdir(), 'nexo-project-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'index.html'), '<h1>Mi sitio</h1>')
  await writeFile(join(root, '.env.local'), 'local test value')
  await mkdir(join(root, '.nexo-audit'))
  await writeFile(join(root, '.nexo-audit/desktop.png'), png)
  const calls = []
  const local = new LocalRunnerWorkspace({ root, uploader: async (directory, meta) => {
    assert.deepEqual(meta, { kind: 'web', title: 'Estudio' })
    assert.deepEqual((await readdir(directory)).sort(), ['dist', 'screenshot.png', 'source'])
    assert.deepEqual(await readdir(join(directory, 'source')), ['index.html'])
    assert.equal(await readFile(join(directory, 'dist/index.html'), 'utf8'), '<h1>Mi sitio</h1>')
    assert.deepEqual(await readFile(join(directory, 'screenshot.png')), png)
    calls.push('upload')
    return { uri: 'gs://runner-uploads/uploads/ana/m1/verified', artifactId: 'verified' }
  } })
  const workspace = {
    exec: (command, options) => command === 'node /opt/nexo/project-verification/browser-audit.mjs dist' ?
      Promise.resolve({ code: 0, timedOut: false, stdout: JSON.stringify({
        performance: 91, accessibility: 99, problems: [], screenshots: { desktop: '.nexo-audit/desktop.png', mobile: '.nexo-audit/mobile.png' },
      }), stderr: '' }) : local.exec(command, options),
    readFile: local.readFile.bind(local), writeFile: local.writeFile.bind(local), uploadArtifact: local.uploadArtifact.bind(local),
  }
  const result = await verifyAndUploadProject(workspace, { async ingest(receipt) {
    assert.equal(receipt.artifactId, 'verified')
    calls.push('ingest')
    return { id: 'estudio', version: 1 }
  } }, { uid: 'ana', projectId: 'estudio', missionId: 'm1' },
  { cwd: '.', template: 'static', title: 'Estudio', review: async () => [], revise: async () => assert.fail() },
  async receipt => { assert.equal(receipt.missionId, 'm1'); calls.push('attest') })
  assert.equal(result.ok, true)
  assert.deepEqual(calls, ['upload', 'attest', 'ingest'])
  assert.ok(!(await readdir(root)).some(name => name.startsWith('.nexo-delivery-')))
})

test('private preview is version-bound, separate-origin, short-lived and sandboxed without connect permissions', async () => {
  const f = await fixture(null)
  const first = await f.upload('m1', 'build1', '<h1>Uno</h1>')
  await f.upload('m2', 'build2', '<h1>Dos</h1>')
  const { url } = await (await f.request(first.previewHref)).json()
  assert.equal(new URL(url).origin, previewOrigin)
  assert.equal((await f.request(first.previewHref, { uid: 'otro' })).status, 404)
  const document = await f.preview(new Request(url))
  assert.equal(await document.text(), '<h1>Uno</h1>')
  const policy = document.headers.get('Content-Security-Policy')
  assert.match(policy, /sandbox allow-scripts;/)
  assert.match(policy, /connect-src 'none'/)
  assert.doesNotMatch(policy, /allow-same-origin/)
  assert.equal(document.headers.get('Set-Cookie'), null)
  assert.equal(document.headers.get('Cache-Control'), 'no-store')
  const asset = await f.preview(new Request(new URL('assets/main.js', url)))
  assert.equal(asset.headers.get('Access-Control-Allow-Origin'), '*')
  assert.equal(await asset.text(), 'document.body.textContent += "!"')
  assert.equal((await f.preview(new Request(url.replace('/p/', '/p/X')))).status, 404)
  assert.equal((await f.preview(new Request(url, { method: 'POST' }))).status, 404)
  assert.equal((await f.preview(new Request(previewOrigin + '/v1/shared/artifacts'))).status, 404)
  const [token] = new URL(url).pathname.split('/').slice(2)
  const payload = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'))
  assert.equal(payload.digest, (await f.projects.version('ana', 'estudio', 1)).digest)
  f.advance(600_000)
  assert.equal((await f.preview(new Request(url))).status, 404)
  const { canPublish } = await (await f.request('/v1/projects/estudio')).json()
  assert.equal(canPublish, false)
  assert.equal((await f.request('/v1/projects/estudio/publish', { method: 'POST', body: { version: 1, slug: 'estudio' } })).status, 503)
})

test('publication requires explicit matching approval, rolls back, stores forms and withdraws reported content', async () => {
  const f = await fixture()
  const path = '/v1/projects/estudio'
  const post = (action, body, opts) => f.request(path + '/' + action, { method: 'POST', body, ...opts })
  await f.upload('m1', 'build1', 'Primera')
  await f.upload('m2', 'build2', 'Segunda')
  const proposal = await f.publications.propose({ uid: 'ana', id: 'estudio', missionId: 'm2', version: 2, slug: 'estudio' })
  const item = (await f.db.get('users/ana/missions/m2/events/0000000000000002')).item
  assert.equal(item.action.target, proposal.url)
  assert.equal(item.preview.href, proposal.screenshotHref)
  assert.match(item.action.summary, new RegExp(proposal.digest))
  const approved = { approvalId: proposal.approvalId, version: proposal.version, digest: proposal.digest }
  assert.equal((await post('publish', approved)).status, 409)
  assert.equal((await post('approve', { ...approved, digest: 'changed' })).status, 409)
  assert.equal((await post('approve', approved, { origin: 'https://other.example.org' })).status, 403)
  assert.equal((await post('approve', approved)).status, 204)
  assert.equal((await post('publish', { ...approved, version: 1 })).status, 409)
  assert.equal((await post('publish', approved)).status, 200)
  assert.equal(await (await f.siteRequest('/')).text(), 'Segunda')
  const rollback = await (await post('rollback', { version: 1 })).json()
  assert.equal((await post('rollback', rollback)).status, 409)
  assert.equal((await post('approve', rollback)).status, 204)
  assert.equal((await post('publish', rollback)).status, 409)
  assert.equal((await post('rollback', rollback)).status, 200)
  assert.equal(await (await f.siteRequest('/')).text(), 'Primera')
  const contact = { fields: { email: 'ana@example.org' }, token: 'valid-contact' }
  assert.equal((await f.siteRequest('/sites/estudio/forms/contacto', { ...contact, token: 'bad' })).status, 403)
  for (let attempt = 0; attempt < 4; attempt++) assert.equal((await f.siteRequest('/sites/estudio/forms/contacto', contact)).status, 202)
  assert.equal(f.notifications.length, 1)
  assert.equal(f.notifications[0].uid, 'ana')
  assert.equal((await f.siteRequest('/sites/estudio/forms/contacto', contact)).status, 429)
  assert.equal((await f.siteRequest('/sites/estudio/reports', { token: 'valid-report', reason: 'Denuncia' })).status, 202)
  assert.equal((await post('withdraw', {})).status, 403)
  assert.equal((await post('withdraw', {}, { uid: 'moderator' })).status, 204)
  const withdrawn = await f.siteRequest('/')
  assert.equal(withdrawn.status, 410)
  assert.match(await withdrawn.text(), /Sitio retirado/)
  assert.equal(f.publicObjects.data.size, 0)
  assert.deepEqual(f.purges, ['estudio', 'estudio', 'estudio'])
})

test('publicación exige comprobación de integridad del host, no el indicador antiguo', async () => {
  const f = await fixture()
  await assert.rejects(f.upload('m1', 'mismatch', 'Build', undefined, '0'.repeat(64)),
    { status: 409, message: 'La salida no coincide con el manifiesto de entrega.' })
  await f.upload('m1', 'legacy', 'Build', undefined, null)
  const key = 'users/ana/projects/estudio/versions/1'
  const build = await f.db.get(key)
  await f.db.transaction(tx => tx.set(key, { ...build, verified: true }))
  const propose = () => f.publications.propose({ uid: 'ana', id: 'estudio', version: 1, slug: 'estudio' })
  await assert.rejects(propose(), { status: 409 })
  await f.upload('m1', 'legacy', 'Build')
  assert.equal((await f.projects.version('ana', 'estudio', 1)).deliveryIntegrityChecked, true)
  assert.equal((await propose()).digest, build.digest)
})

test('repetir publicación es idempotente solo mientras el recibo no venza ni se retire', async () => {
  const f = await fixture()
  const post = (action, body = {}) => f.request('/v1/projects/estudio/' + action, { method: 'POST', body })
  const propose = async () => {
    const { approvalId, version, digest } = await (await post('publish', { version: 1, slug: 'estudio' })).json()
    const consent = { approvalId, version, digest }
    assert.equal((await post('approve', consent)).status, 204)
    return consent
  }
  await f.upload('m1', 'build1', 'Publicación')
  const first = await propose()
  const published = await (await post('publish', first)).json()
  assert.deepEqual(await (await post('publish', first)).json(), published)
  assert.equal((await post('unpublish')).status, 204)
  assert.equal((await post('publish', first)).status, 409)
  assert.equal((await post('approve', first)).status, 409)
  assert.equal((await f.publications.site('estudio')).prefix, null)
  const second = await propose()
  assert.equal((await post('publish', second)).status, 200)
  assert.equal((await post('publish', first)).status, 409)
  f.advance(24 * 60 * 60 * 1000)
  assert.equal((await post('publish', second)).status, 409)
  assert.equal((await post('approve', second)).status, 409)
  assert.equal((await f.publications.site('estudio')).release, second.approvalId)
})

test('captcha fails closed for a valid token issued to another action or site', async () => {
  const verifier = verifyCaptcha('secret', async () => Response.json({ success: true, hostname: 'a.example.org', action: 'contact', score: 0.8 }))
  const input = { token: 'test-token', hostname: 'a.example.org', action: 'contact' }
  assert.equal(await verifier(input), true)
  assert.equal(await verifier({ ...input, hostname: 'b.example.org' }), false)
  assert.equal(await verifier({ ...input, action: 'report' }), false)
})
