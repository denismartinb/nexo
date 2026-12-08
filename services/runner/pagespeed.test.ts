// P19 · I-T1: `pagespeed` con respuesta grabada devuelve LCP, CLS, INP y TTFB tipados; cuota ⇒ reintento.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import test, { type TestContext } from 'node:test'
import type { GoogleAuth } from 'google-auth-library'
import { body, startBroker } from './broker.ts'
import { fieldData, labRun, measurePageSpeed, pagespeedInput, psiClient, type PsiCall } from './pagespeed.ts'
import { executeTool } from './tools/index.ts'
import { measurementsFor } from './tools/pagespeed.ts'
import type { ToolContext } from './tools/types.ts'
import { MemoryRunnerStore } from './store.ts'

const recorded = JSON.parse(readFileSync(new URL('./pagespeed-fixtures/mobile.json', import.meta.url), 'utf8'))
const quotaDay = JSON.parse(readFileSync(new URL('./pagespeed-fixtures/quota-day.json', import.meta.url), 'utf8'))
const withLab = (lcp: number, cls: number, score = 0.87) => structuredClone({ ...recorded, lighthouseResult: { ...recorded.lighthouseResult,
  categories: { performance: { score } }, audits: { ...recorded.lighthouseResult.audits,
    'largest-contentful-paint': { numericValue: lcp }, 'cumulative-layout-shift': { numericValue: cls } } } })
const noSleep = async () => {}

test('I-T1: la respuesta grabada da laboratorio y campo tipados y por separado', () => {
  assert.deepEqual(labRun(recorded), { lcp: 2844, cls: 0.041, ttfb: 215, fcp: 1502, tbt: 183, si: 3121, performance: 87 })
  const field = fieldData(recorded)!
  assert.equal(field.scope, 'url')
  assert.deepEqual(field.metrics.cls, { p75: 0.02, rating: 'bueno' }, 'CLS llega ×100 en CrUX')
  assert.deepEqual(field.metrics.inp, { p75: 168, rating: 'bueno' })
  assert.deepEqual(field.metrics.ttfb, { p75: 612, rating: 'bueno' })
  assert.equal(field.metrics.lcp?.p75, 2031)
  // Sin datos de la URL: los del origen, y se dice. Sin ninguno: null (no hay INP que inventar).
  const origin = fieldData({ ...recorded, loadingExperience: { id: 'x', metrics: {} } })!
  assert.deepEqual([origin.scope, origin.metrics.lcp?.p75], ['origin', 2210])
  assert.equal(fieldData({ lighthouseResult: recorded.lighthouseResult }), null)
})

test('I-T1: mediana de 3 pasadas por estrategia, con el ruido del día y la valoración', async () => {
  const lcps = [2400, 4100, 2600], seen: string[] = []
  let i = 0
  const call: PsiCall = async (_url, strategy) => { seen.push(strategy); return { status: 200, body: withLab(lcps[i++ % 3], 0.05) } }
  const result = await measurePageSpeed('https://web.dev/', call, { sleep: noSleep, now: () => new Date('2026-12-08T08:00:00Z') })
  assert.ok(result.ok)
  assert.deepEqual(seen, ['mobile', 'mobile', 'mobile', 'desktop', 'desktop', 'desktop'])
  assert.equal(result.mobile!.lab.lcp, 2600, 'la mediana descarta la pasada atípica')
  assert.deepEqual(result.mobile!.spread.lcp, [2400, 4100])
  assert.equal(result.mobile!.ratings.lcp, 'mejorable')
  assert.equal(result.mobile!.field?.metrics.inp?.p75, 168)
  assert.equal(result.measuredAt, '2026-12-08T08:00:00.000Z')
  const rows = measurementsFor(result)
  assert.ok(rows.some(r => r.name === 'LCP móvil (laboratorio)' && r.value === 2600 && r.unit === 'ms'))
  assert.ok(rows.some(r => r.name === 'INP móvil (usuarios reales)' && r.value === 168))
  assert.ok(!rows.some(r => /INP .*laboratorio/.test(r.name)), 'no hay INP de laboratorio')
  assert.ok(rows.length <= 20)
})

test('I-T1: cuota por minuto ⇒ reintento con espera; cuota diaria ⇒ error claro sin reintentar', async () => {
  const waits: number[] = []
  let calls = 0
  const minute: PsiCall = async () => ++calls === 1
    ? { status: 429, body: { error: { code: 429, message: "Quota exceeded for quota metric 'Queries' and limit 'Queries per minute'" } } }
    : { status: 200, body: recorded }
  const ok = await measurePageSpeed('https://web.dev/', minute, { strategies: ['mobile'], sleep: async ms => { waits.push(ms) } })
  assert.ok(ok.ok)
  assert.equal(ok.retries, 1)
  assert.deepEqual(waits, [3_000])
  assert.equal(ok.mobile!.runs, 3)

  let daily = 0
  const day: PsiCall = async () => { daily++; return { status: 429, body: quotaDay } }
  const out = await measurePageSpeed('https://web.dev/', day, { sleep: noSleep })
  assert.ok(!out.ok)
  assert.equal(out.problem, 'cuota')
  assert.match(out.detail, /cuota diaria/)
  assert.ok(daily <= 3, 'no insiste con la cuota del día agotada: ' + daily)

  // Error pasajero que no se arregla: se rinde tras los reintentos.
  const down: PsiCall = async () => ({ status: 503, body: {} })
  const gone = await measurePageSpeed('https://web.dev/', down, { strategies: ['mobile'], runs: 1, sleep: noSleep })
  assert.ok(!gone.ok)
  assert.deepEqual([gone.problem, gone.calls, gone.retries], ['servicio', 3, 2])
})

test('una web caída, con acceso o que no carga no se presenta como lenta', async () => {
  const lighthouseError = (message: string): PsiCall => async () => ({ status: 400, body: { error: { code: 400, message } } })
  const caida = await measurePageSpeed('https://example.com/caida', lighthouseError('Lighthouse returned error: ERRORED_DOCUMENT_REQUEST. Lighthouse was unable to reliably load the page you requested. (Status code: 503)'), { sleep: noSleep })
  assert.ok(!caida.ok)
  assert.deepEqual([caida.problem, caida.status, caida.calls], ['caida', 503, 3])
  const privado = await measurePageSpeed('https://example.com/privado', lighthouseError('Lighthouse returned error: ERRORED_DOCUMENT_REQUEST. (Status code: 401)'), { sleep: noSleep })
  assert.ok(!privado.ok && privado.problem === 'acceso')
  const dns = await measurePageSpeed('https://no-existe.example/', lighthouseError('Lighthouse returned error: DNS_FAILURE'), { sleep: noSleep })
  assert.ok(!dns.ok && dns.problem === 'inalcanzable')
  // Error de Lighthouse dentro de un 200.
  const runtime = await measurePageSpeed('https://example.com/', async () => ({ status: 200, body: { lighthouseResult: { runtimeError: { code: 'NO_FCP', message: 'The page did not paint any content.' } } } }), { sleep: noSleep })
  assert.ok(!runtime.ok && runtime.problem === 'inalcanzable')
})

test('solo URL públicas por http(s) y sin credenciales', () => {
  for (const url of ['https://web.dev/', 'http://example.com/x']) assert.ok(pagespeedInput.safeParse({ url }).success, url)
  for (const url of ['https://user:pw@example.com/', 'https://localhost/', 'https://10.0.0.1/', 'ftp://example.com/', 'https://intranet/'])
    assert.ok(!pagespeedInput.safeParse({ url }).success, url)
})

test('el cliente real usa la clave si la hay; si no, la identidad y la cuota del proyecto', async () => {
  const requests: { url: string; headers: Record<string, string> }[] = []
  const fakeFetch = (async (url: string, init: { headers: Record<string, string> }) => {
    requests.push({ url, headers: init.headers })
    return new Response(JSON.stringify(recorded), { status: 200 })
  }) as unknown as typeof fetch
  await psiClient({ key: 'clave', fetch: fakeFetch })('https://web.dev/', 'mobile', AbortSignal.timeout(1_000))
  await psiClient({ token: async () => 'tok', project: 'mov-dev19', fetch: fakeFetch })('https://web.dev/', 'desktop', AbortSignal.timeout(1_000))
  const [withKey, withToken] = requests
  assert.match(withKey.url, /^https:\/\/www\.googleapis\.com\/pagespeedonline\/v5\/runPagespeed\?/)
  assert.match(withKey.url, /key=clave/)
  assert.match(withKey.url, /strategy=MOBILE/)
  assert.equal(withKey.headers.authorization, undefined)
  assert.equal(withToken.headers.authorization, 'Bearer tok')
  assert.equal(withToken.headers['x-goog-user-project'], 'mov-dev19')
  assert.match(withToken.url, /strategy=DESKTOP/)
})

async function rig(t: TestContext, measure: { mode: string } | undefined) {
  const callbacks = createServer(async (req, res) => {
    await body(req, 65_536)
    res.setHeader('content-type', 'application/json').end(JSON.stringify({ mission: { model: 'claude-opus-5-5' }, ...(measure ? { measure } : {}) }))
  }).listen(0, '127.0.0.1')
  await once(callbacks, 'listening')
  t.after(() => { callbacks.closeAllConnections(); callbacks.close() })
  let psiCalls = 0
  const b = await startBroker({ callbacks: new URL('http://127.0.0.1:' + (callbacks.address() as { port: number }).port),
    project: 'test-project', auth: {} as GoogleAuth, host: '127.0.0.1', port: 0,
    pagespeed: async () => { psiCalls++; return { status: 200, body: recorded } } })
  t.after(b.close)
  const post = (payload: unknown) => fetch(`http://127.0.0.1:${b.port}/internal/pagespeed`, { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-nexo-runner-token': 'a'.repeat(64) },
    body: JSON.stringify({ launch: { userId: 'owner', missionId: 'm', seq: 1 }, payload }) })
  return { post, calls: () => psiCalls }
}

test('broker: /internal/pagespeed solo con `measure.pagespeed` encendida', async t => {
  for (const measure of [undefined, { mode: 'off' }, { mode: 'shadow' }]) {
    const { post, calls } = await rig(t, measure)
    assert.equal((await post({ url: 'https://web.dev/' })).status, 403)
    assert.equal(calls(), 0)
  }
  const { post, calls } = await rig(t, { mode: 'on' })
  const logs: string[] = []
  t.mock.method(console, 'log', (line: string) => { logs.push(line) })
  const reply = await post({ url: 'https://web.dev/', strategies: ['mobile'] })
  assert.equal(reply.status, 200)
  const result = await reply.json()
  assert.equal(result.ok, true)
  assert.equal(result.mobile.lab.lcp, 2844)
  assert.equal(calls(), 3)
  const event = logs.map(l => { try { return JSON.parse(l) } catch { return {} } }).find(e => e.event === 'measure.pagespeed')
  assert.deepEqual([event.host, event.ok, event.calls], ['web.dev', true, 3])
  assert.equal((await post({ url: 'https://localhost/' })).status, 502, 'URL no pública: no se mide')
})

test('herramienta: no existe sin la bandera; con ella, medidas listas para routine_record', async () => {
  const store = new MemoryRunnerStore('m', { goal: 'Mide el LCP de web.dev', state: 'running' })
  const off = await executeTool({ store, signal: AbortSignal.timeout(1_000) } as unknown as ToolContext, 'pagespeed', 'toolu_p0', { url: 'https://web.dev/' })
  assert.equal(off.error, true)
  const requests: unknown[] = []
  const ctx = { store, signal: AbortSignal.timeout(5_000), pagespeed: async (request: unknown) => {
    requests.push(request)
    return measurePageSpeed('https://web.dev/', async () => ({ status: 200, body: recorded }), { strategies: ['mobile'], sleep: noSleep })
  } } as unknown as ToolContext
  const on = await executeTool(ctx, 'pagespeed', 'toolu_p1', { url: 'https://web.dev/', strategies: ['mobile'] })
  assert.ok(!on.error)
  const parsed = JSON.parse(on.text)
  assert.deepEqual(requests, [{ url: 'https://web.dev/', strategies: ['mobile'] }])
  assert.ok(parsed.medidas.some((m: { name: string }) => m.name === 'CLS móvil (laboratorio)'))
  assert.match(parsed.notas.join(' '), /mediana de 3 pasadas/)
  const down = await executeTool({ ...ctx, pagespeed: async () => ({ ok: false, url: 'https://x.example/', problem: 'caida', status: 503, detail: 'La web respondió 503', calls: 3, retries: 0 }) } as ToolContext,
    'pagespeed', 'toolu_p2', { url: 'https://x.example/' })
  assert.equal(down.error, true)
  assert.match(down.text, /No inventes valores/)
})
