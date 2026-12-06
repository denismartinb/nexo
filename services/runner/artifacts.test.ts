import assert from 'node:assert/strict'
import test from 'node:test'
import type { Firestore } from '@google-cloud/firestore'
import { GoogleAuth } from 'google-auth-library'
import { csv, uploadDeliverable } from './artifacts/convert.ts'
import { generateDeliverable, parseDeliverable, vertexDeliverableModel } from './artifacts/model.ts'
import { deliverableService } from './artifacts/service.ts'
import { MemoryRunnerStore } from './store.ts'
import { executeTool } from './tools/index.ts'
import type { RunnerWorkspace } from './workspace.ts'

test('valida los cuatro formatos de salida y usa Opus en Vertex global sin desactivar el razonamiento', async () => {
  assert.equal(parseDeliverable('document', '{"title":"Informe","markdown":"# Texto"}').kind, 'document')
  assert.equal(parseDeliverable('chart', '{"title":"Ventas","chart":{"type":"line","label":"€","points":[{"category":"A","value":1}]}}').kind, 'chart')
  assert.equal(parseDeliverable('slides', '{"title":"Charla","slides":[{"title":"Inicio","markdown":"Introducción"}]}').kind, 'slides')
  assert.throws(() => parseDeliverable('table', '{"title":"Tabla","columns":["A","B"],"rows":[[1]]}'))
  assert.throws(() => parseDeliverable('chart', '{"title":"T","chart":{"type":"line","label":"X","points":[{"category":"A","value":"1"}]}}'))
  const model = vertexDeliverableModel('mov-dev19', async (url, body) => {
    assert.match(url, /^https:\/\/aiplatform\.googleapis\.com\/v1\/projects\/mov-dev19\/locations\/global\/publishers\/anthropic\/models\/claude-opus-5-5:rawPredict$/)
    assert.ok(!('thinking' in body))
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"title":"Tabla","columns":["A"],"rows":[[10]]}' }] }
  })
  assert.deepEqual(await generateDeliverable(model, 'table', 'Genera una tabla'), { kind: 'table', title: 'Tabla', columns: ['A'], rows: [[10]] })
  assert.equal(csv([['=1+1', 'a,"b"', -4, null]]), '"\'=1+1","a,""b""","-4",""\r\n')
})

function fakeWorkspace() {
  const files = new Map<string, string>(), uploads: string[][] = []
  let count = 0
  const workspace: RunnerWorkspace = {
    async exec(cmd, opts) {
      if (cmd.startsWith('pandoc') && cmd.includes('--to=html5')) files.set(opts?.cwd + '/output.html', '<p>Texto renderizado</p>')
      return { code: 0, stdout: '', stderr: '', timedOut: false }
    },
    async readFile(path) { return Buffer.from(files.get(path) ?? '') },
    async writeFile(path, content) { files.set(path, String(content)) },
    async uploadArtifact(dir, meta) { uploads.push([dir, meta.kind]); return { artifactId: 'upload-' + ++count, uri: 'gs://artifacts-bucket/entregables/upload-' + count } },
  }
  return { workspace, files, uploads }
}

test('las diapositivas usan HTML sin capacidad de conexión y conservan su tipo al generar', async () => {
  const { workspace, files, uploads } = fakeWorkspace()
  await uploadDeliverable(workspace, { kind: 'slides', title: 'Charla', slides: [{ title: '<Título>', markdown: 'Texto' }] })
  const html = [...files.entries()].find(([key]) => key.endsWith('/out/content.html'))?.[1] ?? ''
  assert.match(html, /connect-src 'none'/)
  assert.match(html, /&lt;Título&gt;/)
  assert.doesNotMatch(html, /allow-same-origin/)
  assert.equal(uploads[0][1], 'file')
})

function fakeFirestore() {
  type Data = Record<string, unknown>
  const mission = 'isolated_users/owner/missions/m1'
  const docs = new Map<string, Data>([
    [mission, { eventSeq: 1, launchSeq: 3 }],
    [mission + '/events/0000000000000001', { type: 'artifact.created', seq: 1, artifact: { kind: 'web', id: 'web' } }],
  ])
  const snapshot = (data?: Data) => ({ data: () => data, get: (key: string) => data?.[key] })
  type Ref = ReturnType<typeof doc>
  function doc(path: string) {
    return { path, collection: (name: string) => collection(path + '/' + name),
      get: async () => snapshot(docs.get(path)), async create(value: Data) { assert.ok(!docs.has(path)); docs.set(path, value) } }
  }
  function collection(path: string) {
    return { doc: (id: string) => doc(path + '/' + id), orderBy: (by: string) => {
      function get(limit = Infinity) {
        const results = [...docs].filter(([name]) => name.startsWith(path + '/') && !name.slice(path.length + 1).includes('/'))
          .map(([, data]) => data).sort((a, b) => Number(b[by]) - Number(a[by])).slice(0, limit)
        return { docs: results.map(snapshot), empty: !results.length }
      }
      return { get: async () => get(), limit: (limit: number) => ({ get: async () => get(limit) }) }
    } }
  }
  const db = { collection, doc, runTransaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({
    get: (ref: Ref) => ref.get(), create: (ref: Ref, data: Data) => ref.create(data),
    set: (ref: Ref, data: Data) => docs.set(ref.path, data),
    update: (ref: Ref, data: Data) => docs.set(ref.path, { ...docs.get(ref.path), ...data }),
  }) } as unknown as Firestore
  return { db, docs, mission }
}

test('versiones en Firestore con eventos reales y lectura pública fijada a una versión', async t => {
  const { db, docs, mission } = fakeFirestore()
  const { workspace, files, uploads } = fakeWorkspace()
  const auth = new GoogleAuth()
  t.mock.method(auth, 'getAccessToken', async () => 'test-credential')
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer test-credential')
    const key = decodeURIComponent(new URL(url).pathname.split('/').at(-1)!)
    const [, upload, file] = key.split('/')
    return new Response(files.get(uploads[Number(upload.split('-').at(-1)) - 1][0] + '/' + file))
  })
  const origin = 'https://agente.example'
  const service = deliverableService({ db, usersCollection: 'isolated_users', shareCollection: 'shares', bucket: 'artifacts-bucket', origin, auth })
  const scope = { uid: 'owner', missionId: 'm1', launchSeq: 3, kind: 'document', prompt: 'Crea un informe' } as const
  const create = service.bindTool(workspace, async () => '{"title":"Informe","markdown":"Primera versión"}', scope)
  assert.throws(() => create(scope))
  const stale = service.bindTool(workspace, async () => assert.fail('El Job anterior no usa el modelo'), { ...scope, launchSeq: 2 })
  await assert.rejects(stale({ kind: scope.kind, prompt: scope.prompt }))
  const store = new MemoryRunnerStore('m1', { goal: scope.prompt, state: 'running' })
  const context = {
    store, missionId: scope.missionId, workspace: service.localWorkspace(), deliverable: create,
    signal: new AbortController().signal, ask: async () => undefined,
    search: async () => assert.fail('No requiere búsqueda'), addSearchUsage: () => {},
  }
  const toolInput = { kind: scope.kind, prompt: scope.prompt }
  const toolResult = await executeTool(context, 'artifact_generate', 'generate-1', toolInput)
  assert.equal(toolResult.error, undefined)
  assert.deepEqual(await executeTool(context, 'artifact_generate', 'generate-1', toolInput), toolResult)
  assert.deepEqual(store.events.map(event => event.type), ['tool.started', 'tool.completed'])
  const first = JSON.parse(toolResult.text).artifact
  const path = '/v1/missions/m1/artifacts/' + first.id
  const access = (path: string, uid?: string, init?: RequestInit) => service.handle(new Request(origin + path, init), uid)
  assert.equal((await access(path, 'otro'))?.status, 404)
  assert.equal((await access(path))?.status, 401)
  assert.equal((await access(path + '/share?version=1', 'owner', { method: 'POST', headers: { Origin: 'https://otro.example' } }))?.status, 403)
  const share = await access(path + '/share?version=1', 'owner', { method: 'POST', headers: { Origin: origin } })
  assert.equal(share?.status, 201)
  const token = new URL((await share?.json()).url).hash.slice(1)
  assert.match(token, /^[a-zA-Z0-9_-]{43}$/)
  assert.ok(![...docs.keys()].some(key => key.includes(token)))
  const second = await service.generate(workspace, async input => {
    assert.match(input.prompt, /Primera versión/)
    return '{"title":"Informe revisado","markdown":"Segunda versión"}'
  }, { ...scope, id: first.id })
  assert.equal(second.version, 2)
  assert.equal(docs.get(mission + '/events/0000000000000001')?.seq, 1)
  assert.equal(docs.get(mission + '/events/0000000000000002')?.type, 'artifact.created')
  assert.equal(docs.get(mission + '/events/0000000000000003')?.type, 'artifact.updated')
  assert.equal(docs.get(mission)?.eventSeq, 3)
  assert.deepEqual((await (await access(path + '/versions', 'owner'))?.json()).map((item: { version: number }) => item.version), [2, 1])
  const publicPath = '/v1/shared/artifacts'
  assert.equal((await access(publicPath))?.status, 404)
  assert.equal((await access(publicPath, undefined, { method: 'POST' }))?.status, 405)
  const response = await access(publicPath, undefined, { headers: { Authorization: 'Bearer ' + token } })
  assert.match(response?.headers.get('Content-Security-Policy') ?? '', /connect-src 'none';.*sandbox$/)
  assert.equal(response?.headers.get('Cache-Control'), 'no-store')
  const view = await response?.json()
  assert.equal(view.title, 'Informe')
  assert.deepEqual(view.exports, [])
  assert.equal(view.href, '')
  assert.match(view.html, /connect-src 'none'/)
})
