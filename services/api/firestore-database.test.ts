import assert from 'node:assert/strict'
import { test } from 'node:test'
import { firestoreDatabaseId } from './firestore-database.ts'

test('Firestore usa la base configurada o nexo por defecto', () => {
  assert.equal(firestoreDatabaseId({}), 'nexo')
  assert.equal(firestoreDatabaseId({ NEXO_FIRESTORE_DATABASE: 'nexo-preview' }), 'nexo-preview')
})
