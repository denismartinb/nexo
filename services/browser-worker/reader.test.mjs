import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PageReader } from './reader.mjs'

const html = (body, head = '') => ({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: Buffer.from(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`) })
const site = {
  'https://hoteles.ejemplo.es/': html(`<div id="root"></div><img src="/foto.jpg"><script>
    document.title = 'Hoteles en Oviedo'
    window.open('https://hoteles.ejemplo.es/popup')
    alert('hola')
    fetch('/api/registro', { method: 'POST', body: 'x' }).catch(() => {})
    fetch('https://10.0.0.1/privado').catch(() => {})
    fetch('http://hoteles.ejemplo.es/inseguro').catch(() => {})
    try { new WebSocket('wss://hoteles.ejemplo.es/ws') } catch {}
    fetch('/api/hoteles.json').then(r => r.json()).then(list => {
      document.getElementById('root').innerHTML = list.map(h => '<p>' + h.name + ': ' + h.price + ' € por noche</p>').join('')
    })
  </script>`),
  'https://hoteles.ejemplo.es/api/hoteles.json': { status: 200, headers: { 'content-type': 'application/json' },
    body: Buffer.from(JSON.stringify([{ name: 'Hotel Catedral', price: 84 }, { name: 'Hostal Uría', price: 61 }])) },
  'https://hoteles.ejemplo.es/viejo': { status: 302, headers: { location: 'https://hoteles.ejemplo.es/nuevo' }, body: Buffer.alloc(0) },
  'https://hoteles.ejemplo.es/nuevo': html('<p>Página nueva</p>'),
}
function fake() {
  const calls = []
  return { calls, fetcher: async (url, { method }) => {
    calls.push(method + ' ' + url.href)
    return site[url.href] ?? { status: 404, headers: { 'content-type': 'text/plain' }, body: Buffer.from('no') }
  } }
}

test('lee una página que se construye con JavaScript y solo deja salir GET a destinos públicos', async () => {
  const { calls, fetcher } = fake()
  const reader = new PageReader({ sandbox: false, fetcher })
  const page = await reader.read('https://hoteles.ejemplo.es/')
  assert.equal(page.title, 'Hoteles en Oviedo')
  assert.match(page.text, /Hotel Catedral: 84 € por noche/)
  assert.match(page.text, /Hostal Uría: 61 € por noche/)
  assert.equal(page.status, 200)
  // Ni el POST, ni la IP privada, ni HTTP, ni WebSocket, ni la imagen, ni la ventana emergente llegan a la red.
  assert.deepEqual(calls.sort(), ['GET https://hoteles.ejemplo.es/', 'GET https://hoteles.ejemplo.es/api/hoteles.json'])
  assert.ok(page.requests.blocked >= 3)
})

test('sigue redirecciones públicas y devuelve la URL final', async () => {
  const { fetcher } = fake()
  const page = await new PageReader({ sandbox: false, fetcher }).read('https://hoteles.ejemplo.es/viejo')
  assert.equal(page.url, 'https://hoteles.ejemplo.es/nuevo')
  assert.equal(page.text, 'Página nueva')
})

test('rechaza destinos no públicos antes de abrir el navegador y falla en errores HTTP', async () => {
  const { calls, fetcher } = fake()
  const reader = new PageReader({ sandbox: false, fetcher, blocked: new Set(['*.bloqueado.es']) })
  for (const url of ['http://hoteles.ejemplo.es/', 'https://127.0.0.1/', 'https://intranet.internal/', 'https://localhost/', 'https://a.bloqueado.es/', 'file:///etc/passwd'])
    await assert.rejects(reader.read(url), { status: url.startsWith('file') ? 403 : 403 })
  assert.deepEqual(calls, [])
  await assert.rejects(reader.read('https://hoteles.ejemplo.es/no-existe'), { status: 502 })
})

test('limita las lecturas simultáneas', async () => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const reader = new PageReader({ sandbox: false, max: 1, fetcher: async url => { await gate; return site[url.href] } })
  const first = reader.read('https://hoteles.ejemplo.es/nuevo')
  await assert.rejects(reader.read('https://hoteles.ejemplo.es/nuevo'), { status: 503 })
  release()
  assert.equal((await first).text, 'Página nueva')
})
