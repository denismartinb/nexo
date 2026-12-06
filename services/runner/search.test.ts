import test from 'node:test'
import assert from 'node:assert/strict'
import { groundedResult, searchInput } from './search.ts'

test('no confunde una respuesta de memoria con una búsqueda y sus fuentes reales', () => {
  assert.throws(() => groundedResult({ candidates: [{ content: { parts: [{ text: 'Una respuesta sin búsqueda.' }] } }] }))
  const result = groundedResult({ candidates: [{ content: { parts: [{ text: 'Extracto obtenido por el proveedor.' }] },
    groundingMetadata: { webSearchQueries: ['documentación oficial'], searchEntryPoint: { renderedContent: '<p>Google Search</p>' }, groundingChunks: [
      { web: { uri: 'https://example.com/docs', title: 'Documentación' } },
      { web: { uri: 'https://example.com/docs', title: 'Documentación repetida' } },
      { web: { uri: 'http://example.com/insecure' } },
    ] } }], usageMetadata: { promptTokenCount: 34, candidatesTokenCount: 12 } })
  assert.equal(result.provider, 'google-search-vertex')
  assert.deepEqual(result.sources, [{ title: 'Documentación repetida', url: 'https://example.com/docs' }])
  assert.deepEqual(result.usage, { inputTokens: 34, outputTokens: 12 })
  assert.deepEqual(result.attribution, { html: '<p>Google Search</p>', queries: ['documentación oficial'] })
  assert.equal(searchInput.safeParse({ query: 'x', extra: true }).success, false)
})
