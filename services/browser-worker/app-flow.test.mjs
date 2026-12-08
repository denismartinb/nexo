// P21 · El verificador usa la app de verdad: añade un gasto, recarga y comprueba (templates/verification/flow.mjs),
// con la política del sitio publicado (origen propio, se puede guardar) y la de la vista previa (caja de arena, no).
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import { parseFlow, runFlow } from '../runner/templates/verification/flow.mjs'

const app = persist => `<!doctype html><html lang="es"><meta charset="utf-8"><title>Gastos</title><main>
<h1>Gastos</h1><p id="aviso"></p>
<form id="f"><label>Concepto <input id="c" required></label><label>Importe <input id="i" inputmode="decimal"></label>
<label for="k">Categoría</label> <select id="k"><option>Comida</option><option>Casa</option></select><button>Añadir gasto</button></form>
<ul id="l"></ul></main><script>
let store = null; try { localStorage.setItem('nexo-app:__probe', '1'); localStorage.removeItem('nexo-app:__probe'); store = localStorage } catch {}
document.getElementById('aviso').textContent = store ? '' : 'Vista previa: los datos no se guardan al recargar'
let items = ${persist} && store ? JSON.parse(store.getItem('nexo-app:gastos') || '[]') : []
const draw = () => { document.getElementById('l').innerHTML = items.map(g => '<li>' + g.c + ' · ' + g.i + ' € · ' + g.k + '</li>').join('') }
document.getElementById('f').onsubmit = e => { e.preventDefault()
  items.push({ c: c.value, i: i.value, k: k.value }); if (${persist} && store) store.setItem('nexo-app:gastos', JSON.stringify(items)); draw(); e.target.reset() }
draw()
</script></html>`

const appPolicy = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'"
let server, base, browser
before(async () => {
  server = createServer((req, res) => {
    const [, kind, policy] = /^\/(good|bad)\/(own|sandbox)\//.exec(req.url) ?? []
    if (!kind) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': appPolicy + (policy === 'sandbox' ? '; sandbox allow-scripts allow-forms' : '') }).end(app(kind === 'good'))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({ executablePath: process.env.NEXO_CHROMIUM || undefined })
})
after(async () => { await browser?.close(); server?.close() })

const flow = parseFlow({ steps: [{ fill: 'Concepto', value: 'Café' }, { fill: 'Importe', value: '2,50' }, { select: 'Categoría', value: 'Casa' },
  { click: 'Añadir gasto' }, { expect: 'Café · 2,50 € · Casa' }, { reload: true }, { expect: 'Café · 2,50 € · Casa' }] }).steps

async function walk(path) {
  const page = await browser.newPage()
  try { await page.goto(base + path); return { problems: await runFlow(page, flow, { timeout: 1_500 }), notice: await page.locator('#aviso').textContent() } }
  finally { await page.close() }
}

test('P21: una app que guarda pasa el recorrido con la política del sitio publicado', async () => {
  assert.deepEqual(await walk('/good/own/'), { problems: [], notice: '' })
})

test('P21: una app que pierde los datos al recargar no pasa, y el problema dice en qué paso', async () => {
  const { problems } = await walk('/bad/own/')
  assert.equal(problems.length, 1)
  assert.match(problems[0], /^Recorrido de uso, paso 7 \(expect «Café · 2,50 € · Casa»\)/)
})

test('P21: en la caja de arena de la vista previa no hay almacenamiento; la app lo dice y el dato no sobrevive', async () => {
  const { problems, notice } = await walk('/good/sandbox/')
  assert.equal(notice, 'Vista previa: los datos no se guardan al recargar')
  assert.match(problems[0], /paso 7/)
})

test('P21: un control que no existe se informa con su nombre, sin colgar el verificador', async () => {
  const page = await browser.newPage()
  try {
    await page.goto(base + '/good/own/')
    const problems = await runFlow(page, [{ click: 'Guardar' }], { timeout: 500 })
    assert.match(problems[0], /paso 1 \(click «Guardar»\)/)
  } finally { await page.close() }
})
