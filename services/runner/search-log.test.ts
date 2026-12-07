import assert from 'node:assert/strict'
import test from 'node:test'
import type { GoogleAuth } from 'google-auth-library'
import { VertexSearch } from './search.ts'

const fakeAuth = (request: () => Promise<unknown>) => ({ getClient: async () => ({ request }) }) as unknown as GoogleAuth
const grounded = { candidates: [{ content: { parts: [{ text: 'Oviedo centro' }] }, groundingMetadata: {
  webSearchQueries: ['hoteles oviedo'], groundingChunks: [{ web: { uri: 'https://example.org/h', title: 'Hotel' } }] } }],
  usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 } }

test('P03 · la búsqueda deja su model.call con tokens, latencia y la tarifa de búsqueda; y también si falla', async t => {
  const lines: Record<string, unknown>[] = []
  t.mock.method(console, 'log', (line: unknown) => { try { lines.push(JSON.parse(String(line))) } catch { /* otra traza */ } })
  await new VertexSearch('mov-dev19', fakeAuth(async () => ({ status: 200, data: grounded })), { models: ['gemini-2.5-flash'] }).search({ query: 'hoteles oviedo' }).catch(() => {})
  await assert.rejects(new VertexSearch('mov-dev19', fakeAuth(async () => { throw Object.assign(new Error('x'), { response: { status: 429 } }) }), { models: ['gemini-2.5-flash'] })
    .search({ query: 'hoteles oviedo' }))
  const calls = lines.filter(l => l.event === 'model.call')
  assert.equal(calls.length, 2)
  assert.equal(calls[0].ok, true)
  assert.equal(calls[0].model, 'gemini-2.5-flash')
  assert.equal(calls[0].inputTokens, 1000)
  // 1.000 × 0,30 $ + 200 × 2,50 $ por millón = 0,08 céntimos + 1,4 de búsqueda con Google.
  assert.equal(Math.round((calls[0].costCents as number) * 1000) / 1000, 1.48)
  assert.deepEqual([calls[1].ok, calls[1].status], [false, 429])
})
