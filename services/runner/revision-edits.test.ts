import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { modelRequests, stopReasonLabel, type ModelReply } from './delivery-model.ts'
import { reviseOutputTokens, sdkOutputTokens } from './model-limits.ts'
import { applyRevisionEdits, RevisionRejected, reviseProject } from './revision-edits.ts'
import { LocalRunnerWorkspace } from './workspace.ts'

const app = 'export function App() {\n  return <table className="cost">\n    <td>Coste</td><td>Margen</td>\n  </table>\n}\n'
const css = '.cost { overflow: hidden; }\n.grid { stroke: #ccc; }\n.grid { stroke: #ccc; }\n'
const sources = { 'src/App.tsx': app, 'src/app.css': css, 'src/App.test.tsx': 'test()', 'vite.config.ts': 'export default {}' }
const rejected = (reason: string) => (error: unknown) => error instanceof RevisionRejected && error.reason === reason

test('aplica varias ediciones exactas en varios archivos y en orden', () => {
  const files = applyRevisionEdits(sources, JSON.stringify([
    { path: 'src/App.tsx', find: '<table className="cost">', replace: '<div className="scroll"><table className="cost">' },
    { path: 'src/App.tsx', find: '  </table>\n', replace: '  </table></div>\n' },
    { path: 'src/app.css', find: 'overflow: hidden;', replace: 'overflow-x: auto;' },
  ]))
  assert.deepEqual([...files.keys()], ['src/App.tsx', 'src/app.css'])
  assert.match(files.get('src/App.tsx')!, /<div className="scroll"><table className="cost">[\s\S]*<\/table><\/div>/)
  assert.equal(files.get('src/app.css'), css.replace('overflow: hidden;', 'overflow-x: auto;'))
})

test('rechaza el parche entero si una edición es ambigua, no existe o está vacía', () => {
  const valid = { path: 'src/App.tsx', find: 'Coste', replace: 'Coste (€)' }
  assert.throws(() => applyRevisionEdits(sources, JSON.stringify([valid, { path: 'src/app.css', find: '.grid { stroke: #ccc; }', replace: '' }])), rejected('ambiguous'))
  assert.throws(() => applyRevisionEdits(sources, JSON.stringify([valid, { path: 'src/App.tsx', find: 'no existe', replace: 'x' }])), rejected('not_found'))
  assert.throws(() => applyRevisionEdits(sources, JSON.stringify([valid, { path: 'src/App.tsx', find: '', replace: 'x' }])), rejected('schema'))
  // La segunda edición ve el resultado de la primera: «Coste» ya no aparece sola.
  assert.throws(() => applyRevisionEdits(sources, JSON.stringify([valid, { path: 'src/App.tsx', find: '<td>Coste</td>', replace: '' }])), rejected('not_found'))
})

test('bloquea archivos nuevos, pruebas, configuración y respuestas con otro formato', () => {
  for (const path of ['src/Nuevo.tsx', 'src/App.test.tsx', 'vite.config.ts', '../src/App.tsx', '/etc/passwd'])
    assert.throws(() => applyRevisionEdits(sources, JSON.stringify([{ path, find: 'e', replace: 'x' }])), error => error instanceof RevisionRejected && ['path', 'schema'].includes(error.reason))
  assert.throws(() => applyRevisionEdits(sources, '[{"path":"src/App.tsx","find":"Coste","replace":"x"'), rejected('json'))
  assert.throws(() => applyRevisionEdits(sources, JSON.stringify([{ path: 'src/App.tsx', text: app }])), rejected('schema'))
  assert.throws(() => applyRevisionEdits(sources, '[]'), rejected('schema'))
})

test('el motivo de parada se reduce a una lista cerrada', () => {
  assert.equal(stopReasonLabel('max_tokens'), 'max_tokens')
  assert.equal(stopReasonLabel('end_turn'), 'end_turn')
  assert.equal(stopReasonLabel('secreto: sk-123'), 'other')
  assert.equal(stopReasonLabel(undefined), 'missing')
})

async function project(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'nexo-revise-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'project/src'), { recursive: true })
  for (const [path, text] of Object.entries(sources)) await writeFile(join(root, 'project', path), text)
  const workspace = new LocalRunnerWorkspace({ root, uploader: async () => { throw new Error('Sin subidas en esta prueba.') } })
  const snapshot = async () => Object.fromEntries(await Promise.all(Object.keys(sources).map(async path => [path, await readFile(join(root, 'project', path), 'utf8')])))
  return { workspace, snapshot }
}
const reply = (text: string, stopReason: ModelReply['stopReason'] = 'end_turn'): ModelReply => ({ text, stopReason, outputTokens: 16_384 })

test('una corrección truncada no cambia fuentes y solo deja metadatos en el log', async t => {
  const { workspace, snapshot } = await project(t)
  const logs = t.mock.method(console, 'error', () => {})
  const sent: string[] = []
  const outcome = await reviseProject({ workspace, cwd: 'project', round: 1, problems: ['Tabla móvil sin desplazamiento'],
    request: async (_system, content) => { sent.push(JSON.stringify(content)); return reply('[{"path":"src/App.tsx","find":"Coste","replace":"COSTE-SECRETO"}]', 'max_tokens') } })
  assert.equal(outcome, 'incomplete')
  assert.deepEqual(await snapshot(), sources)
  assert.match(sent[0], /Tabla móvil sin desplazamiento/)
  assert.deepEqual(JSON.parse(String(logs.mock.calls[0].arguments[0])),
    { event: 'runner.revision_incomplete', round: 1, reason: 'truncated', stopReason: 'max_tokens', outputTokens: 16_384 })
  assert(!logs.mock.calls.some(call => /COSTE-SECRETO|Coste|Tabla/.test(String(call.arguments[0]))))
})

test('un parche multiarchivo con la última edición ambigua no deja escrituras parciales', async t => {
  const { workspace, snapshot } = await project(t)
  t.mock.method(console, 'error', () => {})
  const outcome = await reviseProject({ workspace, cwd: 'project', round: 2, problems: ['p'], request: async () => reply(JSON.stringify([
    { path: 'src/App.tsx', find: 'Coste', replace: 'Coste (€)' },
    { path: 'src/app.css', find: '.grid { stroke: #ccc; }', replace: '.grid { stroke: #999; }' },
  ])) })
  assert.equal(outcome, 'incomplete')
  assert.deepEqual(await snapshot(), sources)
})

test('un parche válido se escribe completo y no toca pruebas ni configuración', async t => {
  const { workspace, snapshot } = await project(t)
  const outcome = await reviseProject({ workspace, cwd: 'project', round: 1, problems: ['p'], request: async () => reply('```json\n' + JSON.stringify([
    { path: 'src/App.tsx', find: 'Margen', replace: 'Margen (%)' },
    { path: 'src/app.css', find: 'overflow: hidden;', replace: 'overflow-x: auto;' },
  ]) + '\n```') })
  assert.equal(outcome, 'applied')
  const after = await snapshot()
  assert.equal(after['src/App.tsx'], app.replace('Margen', 'Margen (%)'))
  assert.equal(after['src/app.css'], css.replace('overflow: hidden;', 'overflow-x: auto;'))
  assert.equal(after['src/App.test.tsx'], sources['src/App.test.tsx'])
  assert.equal(after['vite.config.ts'], sources['vite.config.ts'])
})

function model(_t: TestContext, response: object, options: { allowed?: boolean; continue?: boolean } = {}) {
  const posts: { route: string; maxTokens: number }[] = []
  const receipts: unknown[] = []
  const calls: unknown[] = []
  const request = modelRequests({ launch: { userId: 'synthetic', missionId: 'm', seq: 1 },
    post: async (route: string, body?: unknown) => {
      posts.push({ route, maxTokens: (body as { payload: { max_tokens: number } }).payload.max_tokens })
      return new Response(JSON.stringify(response))
    } } as never,
  { allowed: async () => options.allowed ?? true, recordTurn: async (usage: unknown, _turn?: string, call?: unknown) => { receipts.push(usage); calls.push(call); return options.continue ?? true } } as never)
  return { request, posts, receipts, calls }
}

test('cobra una sola vez la respuesta truncada y solo revise usa el tope global', async t => {
  const usage = { input_tokens: 34_797, output_tokens: 16_384 }
  const { request, posts, receipts } = model(t, { usage, stop_reason: 'max_tokens', content: [{ type: 'text', text: '[{"path"' }] })
  const result = await request('/internal/runner/revise', 's', [])
  assert.deepEqual(result, { text: '[{"path"', stopReason: 'max_tokens', outputTokens: 16_384 })
  await request('/internal/runner/review', 's', [])
  assert.deepEqual(posts.map(post => post.maxTokens), [reviseOutputTokens, 4096])
  assert.equal(sdkOutputTokens, 16_384)
  assert.deepEqual(receipts, [usage, usage])
})

test('sin presupuesto falla cerrado: no llama al modelo o no devuelve la respuesta', async t => {
  const blocked = model(t, { usage: { output_tokens: 1 }, stop_reason: 'end_turn' }, { allowed: false })
  await assert.rejects(blocked.request('/internal/runner/revise', 's', []), /presupuesto/)
  assert.equal(blocked.posts.length, 0)
  const exhausted = model(t, { usage: { output_tokens: 900 }, stop_reason: 'end_turn', content: [{ type: 'text', text: '[]' }] }, { continue: false })
  await assert.rejects(exhausted.request('/internal/runner/revise', 's', []), /Presupuesto de entrega agotado/)
  assert.equal(exhausted.receipts.length, 1)
})

test('tanda 1c: el registro de la llamada lleva el esfuerzo pedido, la parada y la latencia', async t => {
  const { request, calls } = model(t, { usage: { input_tokens: 10, output_tokens: 5 }, stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }] })
  await request('/internal/model', 's', [], undefined, { model: 'claude-opus-5-5', effort: 'medium' })
  const call = calls[0] as { effort: string; stopReason: string; latencyMs: number; status: number }
  assert.equal(call.effort, 'medium')
  assert.equal(call.stopReason, 'end_turn')
  assert.equal(call.status, 200)
  assert.ok(call.latencyMs >= 0)
})
