import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BrowserSessions } from './browser.mjs'
import { allowed, publicIp } from './network.mjs'

test('solo acepta hosts autorizados y direcciones IPv4 públicas', () => {
  const hosts = new Set(['example.com'])
  assert.equal(allowed('https://example.com/forms', hosts).hostname, 'example.com')
  for (const url of ['http://example.com', 'https://other.example', 'https://x@example.com', 'https://example.com:444', 'https://127.0.0.1']) {
    assert.throws(() => allowed(url, hosts), { status: 403 })
  }
  for (const ip of ['127.0.0.1', '169.254.169.254', '10.0.0.1', '::ffff:127.0.0.1']) assert.equal(publicIp(ip), false)
  assert.equal(publicIp('8.8.8.8'), true)
})

test('el operador lee el entregable privado en Chromium sin consultar la red ni aceptar formularios', async () => {
  const network = []
  const sessions = new BrowserSessions({
    sandbox: false, hosts: new Set(['example.com']),
    fetcher: async (...args) => { network.push(args); throw Error('No se esperaba una petición de red.') },
  })
  assert.deepEqual(await sessions.inspect('<title>Guía privada</title><main><h1>Lista de pasos</h1><img src="https://example.com/"></main>'),
    { title: 'Guía privada' })
  await assert.rejects(sessions.inspect('<title>Formulario</title><form><label>Nombre <input name="name"></label></form>'), { status: 422 })
  assert.deepEqual(network, [])
})

test('Chromium separa sesiones; la toma de control bloquea al agente y ningún POST sale antes de aprobar', async () => {
  const network = []
  const sessions = new BrowserSessions({
    sandbox: false, hosts: new Set(['example.com']), writes: new Set(['https://example.com/send']),
    fetcher: async (url, options) => {
      network.push([url.href, options.method])
      return { status: 200, body: '<title>Formulario</title><form method="post" action="/send"><label>Nombre <input name="name"></label></form>',
        headers: { 'content-type': 'text/html' } }
    },
  })
  try {
    let first = await sessions.create('first', 'https://example.com/')
    assert.equal(first.title, 'Formulario')
    assert.ok(first.jpeg)
    first = await sessions.action('first', 'user', { kind: 'take', revision: first.revision })
    await assert.rejects(sessions.action('first', 'agent', { kind: 'fill', index: 0, value: 'X', revision: first.revision }), { status: 409 })
    first = await sessions.action('first', 'user', { kind: 'fill', index: 0, value: 'Dato ficticio', revision: first.revision })
    const second = await sessions.create('second', 'https://example.com/')
    await assert.rejects(sessions.action('second', 'agent', { kind: 'prepare', index: 0, revision: second.revision }), { status: 400 })
    first = await sessions.action('first', 'user', { kind: 'prepare', index: 0, revision: first.revision })
    assert.equal(first.phase, 'approval')
    assert.equal(JSON.stringify(first).includes('Dato ficticio'), false)
    const decision = { kind: 'decision', id: first.approval.id, choice: 'approve', revision: first.revision }
    await assert.rejects(sessions.action('first', 'agent', decision), { status: 409 })
    assert.equal(network.filter(([, method]) => method === 'POST').length, 0)
    assert.equal((await sessions.action('first', 'user', decision)).effect, 'enviado')
    await assert.rejects(sessions.action('first', 'user', decision), { status: 409 })
    assert.equal(network.filter(([, method]) => method === 'POST').length, 1)
  } finally { await Promise.all(['first', 'second'].map(id => sessions.close(id))) }
})

test('*.dominio autoriza los subdominios sin autorizar dominios parecidos', () => {
  const hosts = new Set(['movistar.es', '*.movistar.es'])
  assert.equal(allowed('https://movistar.es/', hosts).hostname, 'movistar.es')
  assert.equal(allowed('https://www.movistar.es/fibra', hosts).hostname, 'www.movistar.es')
  for (const url of ['https://notmovistar.es/', 'https://movistar.es.evil.com/', 'https://www.telefonica.com/']) {
    assert.throws(() => allowed(url, hosts), { status: 403 })
  }
  assert.throws(() => allowed('https://www.example.com/', new Set(['example.com'])), { status: 403 })
})
