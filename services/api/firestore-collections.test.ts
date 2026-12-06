import assert from 'node:assert/strict'
import { test } from 'node:test'
import { firestoreCollectionName, firestoreCollections } from './firestore-collections.ts'

test('el prefijo se aplica a todos los nombres de colección sin cambiar el valor predeterminado', () => {
  const names = Object.keys(firestoreCollections) as (keyof typeof firestoreCollections)[]
  const defaults = names.map(name => firestoreCollectionName(name, {}))
  assert.deepEqual(defaults, Object.values(firestoreCollections))

  const prefix = 'preview_'
  assert.deepEqual(names.map(name => firestoreCollectionName(name, { NEXO_COLLECTION_PREFIX: prefix })),
    defaults.map(name => prefix + name))
})
