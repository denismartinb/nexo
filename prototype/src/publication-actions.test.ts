import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publicationLabels, publicationOptions } from './publication-actions.ts'

test('el Lienzo muestra retirada y restauración solo cuando existen releases aptos para cada acción', () => {
  assert.deepEqual(publicationOptions({ canWithdraw: false, canRestore: false }), [])
  assert.deepEqual(publicationOptions({ canWithdraw: false, canRestore: true }), ['restore'])
  assert.deepEqual(publicationOptions({ canWithdraw: true, canRestore: false }), ['withdraw'])
  assert.deepEqual(publicationOptions({ canWithdraw: true, canRestore: true }).map(action => publicationLabels[action]),
    ['Retirar publicación', 'Volver a versión anterior'])
})
