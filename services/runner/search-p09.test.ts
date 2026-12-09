import assert from 'node:assert/strict'
import test from 'node:test'
import { MODELS, GROUNDING_FEE_CENTS, SEARCH_SETTINGS, SEARCH_TOOL } from '../../packages/contracts/src/router.ts'
import { VertexSearch, finalUrl, resolveSources, today } from './search.ts'
import { needsJavaScript, readable, webFetch, withJavaScript } from './tools/web-fetch.ts'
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

test('P09 (orden del 9-dic): busca primero con 2.5 Flash, con fecha y 8K, esfuerzo low; cobra la tarifa de búsqueda', async () => {
  const logs: any[] = []
  const { auth, calls } = fakeAuth(() => grounded())
  const search = new VertexSearch('test-project', auth, { now: () => new Date('2026-12-07T10:00:00Z'), fetchImpl: redirects, log: l => logs.push(l) })
  const r = await search.search({ query: 'hoteles centro Oviedo' })
  assert.equal(calls[0].model, 'gemini-2.5-flash')
  assert.match(calls[0].data.contents[0].parts[0].text, /^Hoy es lunes, 7 de diciembre de 2026/)
  assert.deepEqual(calls[0].data.tools, [{ googleSearch: {} }])
  assert.equal(calls[0].data.generationConfig.maxOutputTokens, 8192)
  assert.equal(r.text, 'Hostal La Lumbre: 165 € la noche.')
  assert.deepEqual(r.sources, [{ title: 'lumbre.example', url: 'https://lumbre.example/reservas' }])
  const p = MODELS['gemini-2.5-flash'].price
  assert.equal(r.costCents, (p.input * 100 + p.output * 80) / 1e6 + GROUNDING_FEE_CENTS)
  assert.ok(logs.some(l => l.event === 'model.call' && l.thread === 'busqueda' && l.searches === 1 && l.effort === 'low'))
})

test('P09: si 2.5 Flash falla o no trae fuentes reales, usa Hydrogen y lo registra', async () => {
  const logs: any[] = []
  const { auth, calls } = fakeAuth(model => model === 'gemini-2.5-flash' ? { candidates: [{ content: { parts: [{ text: 'de memoria' }] } }] } : grounded())
  const r = await new VertexSearch('test-project', auth, { fetchImpl: redirects, log: l => logs.push(l) }).search({ query: 'hoteles oviedo' })
  assert.deepEqual(calls.map(c => c.model), ['gemini-2.5-flash', 'gemini-4-hydrogen'])
  assert.equal(r.model, 'gemini-4-hydrogen')
  assert.ok(logs.some(l => l.event === 'search.fallback' && l.model === 'gemini-2.5-flash'))
  // La suma de plazos cabe en el corte de 65 s del Runner (antes 60 + 60: la reserva nunca llegaba).
  assert.ok(SEARCH_TOOL.reduce((sum, m) => sum + (SEARCH_SETTINGS[m]?.timeoutMs ?? 0), 0) < 65_000)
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

test('P09: web_fetch pide la lectura con JavaScript solo si la página llega casi vacía, y solo la usa con la bandera encendida', async () => {
  const empty = { trust: 'untrusted', url: 'https://hoteles.example/', aviso: 'La página se construye con JavaScript…', markdown: '' }
  const page = { url: 'https://hoteles.example/lista', status: 200, title: 'Hoteles', text: 'Hotel Catedral: 84 € por noche. Hostal Uría: 61 € por noche.' }
  const signal = new AbortController().signal
  const asked: string[] = []
  const reader = (mode: 'off' | 'shadow' | 'on', withPage = true) => async (url: string) => { asked.push(url); return { mode, ...(withPage ? { page } : {}) } }
  // Página con texto: ni se pregunta al navegador.
  const full = { trust: 'untrusted', url: 'https://a.example/', markdown: 'texto' }
  assert.equal(await withJavaScript(full, reader('on'), signal), full)
  assert.deepEqual(asked, [])
  // Apagada o en sombra: el agente ve lo mismo que antes.
  assert.equal(await withJavaScript(empty, reader('off'), signal), empty)
  assert.equal(await withJavaScript(empty, reader('shadow'), signal), empty)
  assert.equal(await withJavaScript(empty, undefined, signal), empty)
  // Si el navegador falla, también.
  assert.equal(await withJavaScript(empty, async () => { throw new Error('caído') }, signal), empty)
  // Encendida: texto ya pintado, sin aviso, marcado como no fiable y con la URL final.
  const read = await withJavaScript(empty, reader('on'), signal) as Record<string, string>
  assert.equal(read.url, 'https://hoteles.example/lista')
  assert.equal(read.trust, 'untrusted')
  assert.match(read.markdown, /Hotel Catedral: 84 €/)
  assert.equal(read.aviso, undefined)
  // Encendida pero sin texto ni en el navegador: aviso honesto.
  const blank = await withJavaScript(empty, async () => ({ mode: 'on' as const, page: { ...page, text: ' ' } }), signal) as Record<string, string>
  assert.match(blank.aviso, /ni abriéndola en el navegador/)
  // La herramienta lo encadena.
  const tool = await webFetch.execute({ signal, fetchPage: async () => empty, readPage: reader('on') } as any, { url: 'https://hoteles.example/' }, 't1')
  assert.match(tool.text!, /Hostal Uría: 61 €/)
})
