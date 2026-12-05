import assert from 'node:assert/strict'
import test from 'node:test'
import { richBlocks } from './rich-content.ts'

test('distingue cabeceras y tablas de texto ordinario con barras', () => {
  assert.deepEqual(richBlocks('## Resumen\n| Uno | Dos |\n| --- | :---: |\n| A | B |\nA | B | C'), [
    { kind: 'heading', text: 'Resumen' },
    { kind: 'table', headings: ['Uno', 'Dos'], rows: [['A', 'B']] },
    { kind: 'paragraph', text: 'A | B | C' },
  ])
})

test('mantiene el HTML sin procesar como texto', () => {
  assert.deepEqual(richBlocks('<img src=x>'), [{ kind: 'paragraph', text: '<img src=x>' }])
})
