import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const [baseURL, output] = process.argv.slice(2)
assert(baseURL && output, 'Usage: node tests/visual/audit.mjs <local Brisa URL> <artboard output directory>')
const clock = new Date('2026-10-01T10:00:00Z')
const goal = 'Diseña un cartel para la inauguración'
const id = 'a'.repeat(64)
const poster = { version: 1, at: +clock, background: '#ff4a1c', titleSize: 30, title: 'Inauguración', subtitle: 'Un nuevo espacio', action: 'Ven a conocernos' }
const mission = { id, goal, state: 'completed', createdAt: +clock, design: true, designVersion: poster,
  plan: [{ version: 1, nodes: [{ id: 'draft', title: 'Texto', tool: 'draft', instruction: 'Preparar el texto' }] }],
  steps: { draft: { state: 'done' } }, decisions: [], events: [], chat: [{ role: 'assistant', text: 'El cartel está listo.' }] }
const rules = [
  ...[['Ventas online', '+12% este mes'], ['Tu web', '1.240 visitas · 7 días'], ['Competencia', '3 novedades hoy']]
    .map(([title, text], i) => ({ id: 'topic-' + i, title, active: true, nextAt: null, trigger: { kind: 'monitor' }, action: { kind: 'notice', text } })),
  ...['Resumen del día', 'Revisar reseñas nuevas', 'Vigilar el precio de la impresora']
    .map((title, i) => ({ id: 'routine-' + i, title, active: i < 2, nextAt: null, trigger: { kind: 'schedule' }, action: { kind: 'mission', goal: title } })),
]
const browser = await chromium.launch()
try {
  for (const [name, width, height] of [['FocoZ3Brisa', 1440, 900], ['FocoZ3BrisaMovil', 390, 844]]) {
    for (const dpr of [1, 2]) {
      const page = await browser.newPage({ baseURL, viewport: { width, height }, deviceScaleFactor: dpr, reducedMotion: 'reduce', timezoneId: 'UTC', colorScheme: 'light' })
      page.setDefaultTimeout(5000)
      await page.clock.setFixedTime(clock)
      await page.addInitScript(() => localStorage.setItem('nexo.brisa.local-owner.first-use', 'done'))
      await page.route('**/v1/day', route => route.fulfill({ json: { missions: [], working: 0, pending: 0 } }))
      await page.route('**/v1/timeline*', route => route.fulfill({ json: { missions: [], nextCursor: null } }))
      await page.route('**/v1/automations', route => route.fulfill({ json: rules }))
      await page.route('**/v1/missions/' + id, route => route.fulfill({ json: mission }))
      await page.route('**/v1/missions/' + id + '/design', route => route.fulfill({ json: { revisions: [poster] } }))
      for (const view of ['home', 'chat', 'chat-canvas']) {
        await page.goto(view === 'home' ? '/' : '/chat?m=' + id)
        await page.locator('form').first().waitFor()
        if (view === 'home') await page.locator('#day-title').waitFor({ state: 'attached' })
        if (view === 'chat-canvas') {
          await page.getByRole('button', { name: 'Abrir diseño' }).click()
          await page.getByRole('region', { name: 'Editor de diseño' }).waitFor()
        }
        const observed = await page.evaluate(() => {
          const query = selector => document.querySelector(selector)
          const box = node => {
            if (!node?.getClientRects().length) return null
            const { x, y, width, height } = node.getBoundingClientRect()
            const css = getComputedStyle(node)
            return { bounds: [x, y, width, height].map(value => +value.toFixed(2)), radius: css.borderRadius,
              padding: css.padding, font: css.fontSize, line: css.lineHeight, tracking: css.letterSpacing,
              gap: css.gap, colors: [css.color, css.backgroundColor, css.borderTopColor], animation: css.animationDuration,
              track: css.backgroundSize, transition: css.transitionDuration, columns: css.gridTemplateColumns }
          }
          const selectors = {
            root: '[data-brisa-main]', hero: '[aria-label="Tu equipo, en marcha"]', word: '[class*="_word_"]',
            wordFirst: '[class*="_word_"] > span', wordCenter: '[class*="_anchor_"]', heroCanvas: '[class*="_particles_"]',
            heroHead: '[aria-label="Tu equipo, en marcha"] > header', selector: '[aria-label="Palabra del héroe"]',
            heroCounters: '[class*="_counters_"] > button', count: '[class*="_counters_"] strong', intro: '[class*="_intro_"]',
            composer: 'form', submit: 'form button[type=submit]', presets: '[aria-label="Sugerencias de encargo"]',
            chip: '[aria-label="Sugerencias de encargo"] button', day: '#day-title', filter: '[aria-label="Filtrar tu día"] button',
            card: '[class*="_cards_"] > article', toggle: '[role="switch"]', nav: '[class*="_bottomNav_"]',
            activeNav: '[class*="_bottomNav_"] [aria-current]', mobileBackdrop: '[class*="_chatBackdrop_"]',
            header: '[class*="_chatHeader_"]', chat: '[class*="_chatColumn_"]', thread: '[aria-label="Chat de esta misión"]',
            bubble: '[class*="_bubble_"]', assistant: '[class*="_assistant_"]', agents: '[class*="_agents_"]',
            agent: '[class*="_agent_"]', progress: '[class*="_agent_"] progress', approval: '[aria-label="Decisión pendiente"]',
            approvalButton: '[aria-label="Decisión pendiente"] button', panel: '[class*="_panel_"][aria-labelledby]',
            panelBar: '[class*="_panel_"][aria-labelledby] > header', designGrid: '[class*="_layout_"]',
            poster: '[aria-label="Editor de diseño"] canvas[role="img"]', handle: '[class*="_handle_"]',
          }
          const buffer = query(selectors.heroCanvas)
          const visible = selector => [...document.querySelectorAll(selector)].find(node => node.getClientRects().length)
          return { ...Object.fromEntries(Object.entries(selectors).map(([key, selector]) => [key, box(visible(selector))]).filter(([, value]) => value)),
            ...(buffer ? { buffer: [buffer.width, buffer.height] } : {}),
            activeAnimations: document.getAnimations().length, text: [...document.querySelectorAll('h1, h2, h3')].filter(node => node.getClientRects().length).map(node => node.textContent.trim()) }
        })
        console.log(JSON.stringify({ name, dpr, view, observed }))
        if (dpr !== 1) continue
        const actual = await page.screenshot({ path: resolve(output, name + '-' + view + '-app.png'),
          style: 'canvas[aria-hidden="true"] { visibility:hidden !important }' })
        const expected = await readFile(resolve(output, name + '-' + view + '.png'))
        const distinct = await page.evaluate(async ([app, art]) => {
          const pixels = async source => {
            const img = new Image()
            img.src = 'data:image/png;base64,' + source
            await img.decode()
            const canvas = document.createElement('canvas')
            Object.assign(canvas, { width: img.width, height: img.height })
            const context = canvas.getContext('2d')
            context.drawImage(img, 0, 0)
            return context.getImageData(0, 0, img.width, img.height).data
          }
          const [a, b] = await Promise.all([pixels(app), pixels(art)])
          if (a.length !== b.length) throw new Error('Capture dimensions differ')
          let count = 0
          for (let i = 0; i < a.length; i += 4) {
            if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) count++
          }
          return 400 * count / a.length
        }, [actual.toString('base64'), expected.toString('base64')])
        console.log(JSON.stringify({ name, view, distinctPixelsPercent: +distinct.toFixed(2), meetsBudget: distinct <= 0.5 }))
        if (distinct > 0.5) process.exitCode = 1
      }
      await page.close()
    }
  }
} finally { await browser.close() }
