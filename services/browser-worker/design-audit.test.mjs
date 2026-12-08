// P23 · Rúbrica de diseño en un navegador real (templates/verification/design.mjs): objetivos táctiles de 44 px en móvil,
// tipografía del sistema y modo oscuro.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import { darkModeProblems, pageDesign } from '../runner/templates/verification/design.mjs'

const good = `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Gastos</title>
<style>
  :root { color-scheme: light dark; --bg: #f7f7f5; --fg: #1d1d1b }
  @media (prefers-color-scheme: dark) { :root { --bg: #121212; --fg: #f2f2f0 } }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--fg) }
  button, input[type=text] { min-height: 44px; min-width: 44px; font: inherit }
  label.row { display: flex; align-items: center; gap: 8px; min-height: 44px }
</style>
<main><h1>Gastos</h1><p>Lee la <a href="#ayuda">ayuda</a> antes de empezar.</p>
<label class="row"><input type="checkbox"> Recordarme</label>
<input type="text" aria-label="Concepto"><button>Añadir</button></main></html>`

const bad = `<!doctype html><html lang="es"><meta charset="utf-8"><title>Gastos</title>
<style>body { font-family: Georgia, serif; background: #fff; color: #222 } button { height: 28px; padding: 0 6px; font: 12px Georgia }</style>
<main><h1>Gastos</h1><nav><a href="#a" style="display:inline-block;padding:2px">Inicio</a></nav>
<button>+</button><button>Borrar</button><input type="checkbox" aria-label="Hecho"></main></html>`

let browser
before(async () => { browser = await chromium.launch({ executablePath: process.env.NEXO_CHROMIUM || undefined }) })
after(async () => { await browser?.close() })

async function look(html, { mobile = true, colorScheme = 'light' } = {}) {
  const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, colorScheme })
  try {
    const page = await context.newPage()
    await page.setContent(html)
    return await pageDesign(page, { mobile })
  } finally { await context.close() }
}

test('P23: una página con la guía pasa: 44 px, enlaces dentro del texto exentos, casilla con su etiqueta, sistema y oscuro', async () => {
  const light = await look(good)
  assert.deepEqual(light.problems, [])
  const dark = await look(good, { colorScheme: 'dark' })
  assert.deepEqual(darkModeProblems(light.appearance, dark.appearance), [])
  assert.notEqual(light.appearance.background, dark.appearance.background)
})

test('P23: controles pequeños, fuente que no es del sistema y sin modo oscuro se detectan con su medida', async () => {
  const light = await look(bad)
  assert.equal(light.problems.length, 2)
  assert.match(light.problems[0], /^Diseño · objetivos de 44 px: 4 controles más pequeños en móvil: «Inicio» \d+×\d+ px; «\+» \d+×28 px/)
  assert.match(light.problems[1], /^Diseño · tipografía: «body» empieza por «georgia»/)
  const dark = await look(bad, { colorScheme: 'dark' })
  assert.match(darkModeProblems(light.appearance, dark.appearance)[0], /^Diseño · modo oscuro/)
  // En escritorio no se miden objetivos táctiles.
  assert.equal((await look(bad, { mobile: false })).problems.filter(p => p.includes('44 px')).length, 0)
})
