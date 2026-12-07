import assert from 'node:assert/strict'
import test from 'node:test'
import { MODELS, GROUNDING_FEE_CENTS } from '../../packages/contracts/src/router.ts'
import { VertexSearch, finalUrl, resolveSources, today } from './search.ts'
import { needsJavaScript, readable } from './tools/web-fetch.ts'
import { webSearch } from './tools/search.ts'

const grounded = (uri = 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc') => ({
  candidates: [{ content: { parts: [{ text: 'pienso', thought: true }, { text: 'Hostal La Lumbre: 165 € la noche.' }] },
    groundingMetadata: { webSearchQueries: ['hoteles oviedo'], groundingChunks: [{ web: { uri, title: 'lumbre.example' } }] } }],
  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, thoughtsTokenCount: 30 } })

function fakeAuth(handler: (model: string, data: any) => any) {
  const calls: { model: string; data: any }[] = []
  return { calls, auth: { getClient: async () => ({ request: async ({ url, data }: { url: string; data: any }) => {
    const model = /models\/([^:]+):/.exec(url)![1]
    calls.push({ model, data })
    return { status: 200, data: handler(model, data) }
  } }) } as any }
}
const redirects = (async (url: string) => new Response(null, { status: 302, headers: { location: url.endsWith('abc') ? 'https://lumbre.example/reservas' : 'http://inseguro.example' } })) as typeof fetch

test('P09: busca con Gemini 4 Hydrogen, con fecha, pensamiento y 8K; cobra la tarifa de búsqueda', async () => {
  const logs: any[] = []
  const { auth, calls } = fakeAuth(() => grounded())
  const search = new VertexSearch('test-project', auth, { now: () => new Date('2026-12-07T10:00:00Z'), fetchImpl: redirects, log: l => logs.push(l) })
  const r = await search.search({ query: 'hoteles centro Oviedo' })
  assert.equal(calls[0].model, 'gemini-4-hydrogen')
  assert.match(calls[0].data.contents[0].parts[0].text, /^Hoy es lunes, 7 de diciembre de 2026/)
  assert.deepEqual(calls[0].data.tools, [{ googleSearch: {} }])
  assert.equal(calls[0].data.generationConfig.maxOutputTokens, 8192)
  assert.ok(calls[0].data.generationConfig.thinkingConfig)
  assert.equal(r.text, 'Hostal La Lumbre: 165 € la noche.')
  assert.deepEqual(r.sources, [{ title: 'lumbre.example', url: 'https://lumbre.example/reservas' }])
  const p = MODELS['gemini-4-hydrogen'].price
  assert.equal(r.costCents, (p.input * 100 + p.output * 80) / 1e6 + GROUNDING_FEE_CENTS)
  assert.ok(logs.some(l => l.event === 'model.call' && l.thread === 'busqueda' && l.searches === 1 && l.effort === 'medium'))
})

test('P09: si Hydrogen falla o no trae fuentes reales, usa 2.5 Flash y lo registra', async () => {
  const logs: any[] = []
  const { auth, calls } = fakeAuth(model => model === 'gemini-4-hydrogen' ? { candidates: [{ content: { parts: [{ text: 'de memoria' }] } }] } : grounded())
  const r = await new VertexSearch('test-project', auth, { fetchImpl: redirects, log: l => logs.push(l) }).search({ query: 'hoteles oviedo' })
  assert.deepEqual(calls.map(c => c.model), ['gemini-4-hydrogen', 'gemini-2.5-flash'])
  assert.equal(r.model, 'gemini-2.5-flash')
  assert.ok(logs.some(l => l.event === 'search.fallback' && l.model === 'gemini-4-hydrogen'))
  const none = fakeAuth(() => ({ candidates: [{ content: { parts: [{ text: 'x' }] } }] }))
  await assert.rejects(new VertexSearch('test-project', none.auth, { log: () => {} }).search({ query: 'hoteles oviedo' }), /fuentes/)
})

test('P09: enlaces finales; sin destino HTTPS se conserva la redirección marcada; otros enlaces no se tocan', async () => {
  assert.equal(await finalUrl('https://lumbre.example/x', redirects), 'https://lumbre.example/x')
  assert.equal(await finalUrl('https://vertexaisearch.cloud.google.com/grounding-api-redirect/zzz', redirects), undefined)
  const sources = await resolveSources([
    { title: 'a', url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc' },
    { title: 'a2', url: 'https://lumbre.example/reservas' },
    { title: 'b', url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/zzz' }], redirects)
  assert.deepEqual(sources, [{ title: 'a2', url: 'https://lumbre.example/reservas' },
    { title: 'b', url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/zzz', redirect: true }])
  assert.match(today(new Date('2026-12-12T23:30:00Z')), /13 de diciembre/) // hora de Madrid
})

test('P09: web_search cobra a la misión el coste con la tarifa de búsqueda y devuelve la fecha', async () => {
  let charged: any
  const out = await webSearch.execute({ search: async () => ({ provider: 'google-search-vertex', text: 't', sources: [], usage: { inputTokens: 1, outputTokens: 1 },
    model: 'gemini-4-hydrogen', costCents: 1.43, date: 'lunes, 7 de diciembre de 2026' }), addSearchUsage: (u: any) => { charged = u } } as any, { query: 'hoteles oviedo' }, 'id')
  assert.equal(charged.costCents, 1.43)
  assert.match(out.text, /7 de diciembre/)
})

test('P09: web_fetch lee JSON y avisa de las páginas hechas con JavaScript', () => {
  assert.ok(readable('application/json') && readable('application/ld+json') && readable('text/html'))
  assert.ok(!readable('application/pdf') && !readable('image/png'))
  assert.equal(needsJavaScript('<html><body><div id="root"></div><script src="a.js"></script></body></html>', ''), true)
  assert.equal(needsJavaScript('<script></script><script></script><script></script>', 'x'.repeat(50)), true)
  assert.equal(needsJavaScript('<p>texto</p><script></script>', 'x'.repeat(2000)), false)
})
