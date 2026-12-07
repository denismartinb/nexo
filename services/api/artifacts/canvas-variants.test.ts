import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { chooseCanvasVariant } from './canvas-variants.ts'
test('choosing a variant archives the original and alternatives but keeps unrelated frames', () => {
  const frame = { type: 'frame', name: 'Marco', x: 20, y: 30, w: 620, h: 877 }
  const content = { nodes: [{ ...frame, id: 'original' }, { ...frame, id: 'a', variantOf: 'original', x: 800 }, { ...frame, id: 'b', variantOf: 'original', x: 1600 }, { ...frame, id: 'post' }, { ...frame, id: 'child', type: 'rect', parentId: 'original' }] }
  const result = chooseCanvasVariant(content, 'a')
  assert.deepEqual(result.nodes.map(node => node.id), ['a', 'post'])
  assert.deepEqual(result.archivedNodes?.map(node => node.id), ['original', 'b', 'child'])
  assert.equal(result.nodes[0].x, 20); assert.equal(result.nodes[0].variantOf, undefined)
  assert.equal(content.nodes.length, 5)
})
test('arbitrary frames cannot archive a canvas', () => assert.throws(() => chooseCanvasVariant({ nodes: [{ id: 'frame', type: 'frame', name: 'A4', x: 0, y: 0, w: 620, h: 877 }] }, 'frame')))
