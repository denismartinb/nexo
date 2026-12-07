import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { applyCanvasPatch } from './artifact-editing.ts'
import { parseOutput } from '../../packages/contracts/src/outputs.ts'
import { sheetOps } from './artifacts/editing-schema.ts'
import type { CanvasNode } from '../../packages/contracts/src/editing.ts'

const nodes: CanvasNode[] = [
  { id: 'frame', type: 'frame', name: 'A4', x: 0, y: 0, w: 620, h: 877 },
  { id: 'title', parentId: 'frame', type: 'text', name: 'Título', x: 20, y: 20, w: 300, h: 50 },
]
test('canvas patches are atomic, reject duplicates, orphans and cycles', () => {
  assert.throws(() => applyCanvasPatch(nodes, { summary: 'Error', set: [{ nodeId: 'title', props: { parentId: 'missing' } }], add: [], remove: [] }))
  assert.throws(() => applyCanvasPatch(nodes, { summary: 'Error', set: [{ nodeId: 'frame', props: { parentId: 'title' } }], add: [], remove: [] }))
  assert.throws(() => applyCanvasPatch(nodes, { summary: 'Error', set: [], add: [nodes[0]], remove: [] }))
  assert.equal(nodes[1].parentId, 'frame')
})
test('deleting a frame deletes descendants as a single patch', () => assert.deepEqual(applyCanvasPatch(nodes, { summary: 'Borrar', set: [], add: [], remove: ['frame'] }), []))
test('show rejects invalid props, mismatched columns, unsafe URLs and invalid quiz answer', () => {
  for (const input of [
    { component: 'unknown', props: {} },
    { component: 'comparison', props: { title: 'Costes', columns: ['A'], rows: [{ cells: [1, 2] }] } },
    { component: 'images', props: { title: 'Imagen', images: [{ id: 'x', url: 'javascript:alert(1)', alt: 'No' }] } },
    { component: 'quiz', props: { title: 'Quiz', question: '¿Cuál?', answers: ['A', 'B'], correct: 3, explanation: 'No' } },
    { component: 'mini_app', props: { title: 'Calculadora', kind: 'mortgage', amount: Infinity } },
  ]) assert.throws(() => parseOutput(input))
})
test('show retains structured props without executing arbitrary mini app code', () => {
  const input = { component: 'mini_app', props: { title: 'Hipoteca', kind: 'mortgage', amount: 200000, rate: 3, years: 25 } }
  assert.deepEqual(parseOutput(input), input)
  assert.throws(() => parseOutput({ ...input, props: { ...input.props, code: 'alert(1)' } }))
})
test('sheet operations reject malformed cells before a transaction', () => {
  assert.throws(() => sheetOps.parse([{ op: 'set', tab: 's', a1: 'A0', cell: { v: 1 } }]))
  assert.throws(() => sheetOps.parse([{ op: 'set', tab: 's', a1: 'A1', cell: { v: 1, f: 'eval(1)' } }]))
})
