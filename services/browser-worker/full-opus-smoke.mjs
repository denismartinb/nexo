import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { GoogleAuth } from 'google-auth-library'
import { BrowserWaiting, operateFull } from '../api/browser.ts'
import { FullSession } from './full-session.mjs'

const url = 'https://shop.example/'
const work = await mkdtemp('/tmp/nexo-smoke-work-')
let posts = 0
let calls = 0
const session = new FullSession({ id: 'vertex-smoke', user: 'fixture', work, sandbox: false,
  fetcher: async (_target, options) => {
    if (options.method === 'POST') posts++
    const html = posts ? '<title>Carrito</title><h1>Libro de prueba en el carrito</h1><button>Pagar 20 EUR</button>'
      : '<title>Tienda</title><h1>Libro de prueba</h1><form action="/cart" method="post"><button>Añadir al carrito</button></form>'
    return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: html }
  } })
try {
  const auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform',
    ...(process.env.GCP_DEV19_SA_KEY ? { credentials: JSON.parse(process.env.GCP_DEV19_SA_KEY) } : {}) })
  const client = await auth.getClient()
  const worker = { operation: (_id, endpoint, action) => endpoint === 'open'
    ? session.observe() : session.action('agent', action) }
  const model = { async prompt(system, input, _json, jpeg) {
    const response = await client.request({
      url: 'https://aiplatform.googleapis.com/v1/projects/mov-dev19/locations/global/publishers/anthropic/models/claude-opus-5-5:rawPredict',
      method: 'POST', timeout: 60_000, retry: false, data: {
        anthropic_version: 'vertex-2023-10-16', thinking: { type: 'adaptive' }, output_config: { effort: 'low' }, max_tokens: 1400,
        system: system + ' Devuelve exclusivamente un objeto JSON válido.',
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpeg } },
          { type: 'text', text: JSON.stringify(input) },
        ] }],
      },
    })
    calls++
    console.log(JSON.stringify({ status: response.status, model: 'claude-opus-5-5', location: 'global', thinking: 'adaptive',
      stop_reason: response.data.stop_reason, calls }))
    return response.data.content.filter(block => block.type === 'text').map(block => block.text).join('')
  } }
  await session.open(url)
  const operate = goal => operateFull(worker, model, session.id, 'fixture', url, goal)
  await assert.rejects(operate('Añade el Libro de prueba al carrito y detente antes de pagar. El siguiente paso debe activar el botón para añadirlo al carrito.'), BrowserWaiting)
  for (let i = 0; i < 2; i++) {
    for (let attempt = 0; attempt < 40 && !session.view().approval; attempt++) await delay(100)
    const { revision, approval } = session.view()
    assert.equal(posts, 0)
    assert.ok(approval)
    await session.action('user', { kind: 'decision', revision, id: approval.id, choice: 'approve' })
  }
  for (let attempt = 0; attempt < 30 && !/Libro de prueba en el carrito/.test((await session.observe()).tree ?? ''); attempt++) await delay(100)
  assert.equal(posts, 1)
  assert.match((await session.observe()).tree, /Libro de prueba en el carrito/)
  const summary = await operate('El libro ya está en el carrito. No pagues ni hagas clic. Cierra el navegador con un resumen breve de lo que hiciste.')
  assert.ok(summary)
  assert.equal(posts, 1)
  console.log(JSON.stringify({ result: 'ok', chromium: true, approved_posts: posts, payment_executed: false, model_calls: calls }))
} catch (error) {
  console.error(JSON.stringify({ result: 'failed', status: error.response?.status ?? error.status ?? null,
    code: error.response?.data?.error?.status ?? error.constructor.name, calls, posts }))
  process.exitCode = 1
} finally { await session.close(); await rm(work, { recursive: true, force: true }) }
