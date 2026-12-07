import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const [source, output] = process.argv.slice(2)
assert(source && output, 'Usage: node tests/visual/artboards.mjs <fuente> <existing output directory>')
const shim = await readFile(new URL('./support.js', import.meta.url), 'utf8')
const fonts = new URL('../../src/fonts/', import.meta.url)
const clock = new Date('2026-10-01T10:00:00Z')
const origin = 'https://brisa-artboards.test'
const browser = await chromium.launch()
const layouts = [
  { name: 'FocoZ3Brisa', width: 1440, height: 900, hero: [12, 12, 1416, 520], composer: [340, 500, 760, 68] },
  { name: 'FocoZ3BrisaMovil', width: 390, height: 844, hero: [10, 10, 370, 350], composer: [18, 330, 354, 58] },
]
try {
  for (const { name, width, height, hero, composer } of layouts) {
    const raw = await readFile(resolve(source, name + '.dc.html'), 'utf8')
    const logic = raw.match(/<script type="text\/x-dc" data-dc-script data-props='([^']+)'>([\s\S]+?)<\/script>/)
    assert(logic, 'Missing component in ' + name)
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce', timezoneId: 'UTC' })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.clock.setFixedTime(clock)
    await page.route(origin + '/**', route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/fonts.css') return route.fulfill({ path: new URL('fonts.css', fonts).pathname, contentType: 'text/css' })
      if (path.endsWith('.woff2')) return route.fulfill({ path: new URL(path.slice(1), fonts).pathname })
      if (path === '/support.js') return route.fulfill({ contentType: 'text/javascript', body: shim })
      if (path === '/component.js') return route.fulfill({ contentType: 'text/javascript',
        body: logic[2] + '\nawait document.querySelector("x-dc").renderSnapshot(Component, ' + JSON.stringify(JSON.parse(logic[1])) +
          ', JSON.parse(document.documentElement.dataset.state)); document.documentElement.dataset.rendered = "true";' })
      const state = path.includes('/chat') ? { view: 'chat', missions: [{ id: 'design', kind: 'design', goal: 'Diseña un cartel para la inauguración', start: +clock - 20_000, dec: null }],
        ...(path.includes('canvas') ? { panel: 'canvas' } : {}) } : {}
      const body = raw.replace(logic[0], '<script type="module" src="/component.js"></script>')
        .replace(/https:\/\/fonts\.googleapis\.com\/css2[^"]+/, '/fonts.css')
        .replace('<html lang="es">', '<html lang="es" data-state=\'' + JSON.stringify(state) + '\'>')
      return route.fulfill({ contentType: 'text/html', body })
    })
    const measurements = {}
    for (const view of ['home', 'chat', 'chat-canvas']) {
      await page.goto(origin + '/' + view)
      await page.locator('html[data-rendered=true]').waitFor({ state: 'attached', timeout: 4000 }).catch(error => {
        throw new Error(name + ': ' + (errors.join('; ') || error.message))
      })
      assert(await page.evaluate(() => document.fonts.check('600 24px "Inter Tight"')), 'Inter Tight did not load')
      if (width === 390 && view === 'home') {
        await page.addStyleTag({ content: '.scroll > div[style*="height: 330px"], .scroll > div[style*="height:330px"] { box-sizing:border-box }' })
      }
      const boxes = await page.evaluate(() => {
        const box = element => {
          if (!element) return null
          const { x, y, width, height } = element.getBoundingClientRect()
          return [x, y, width, height, getComputedStyle(element).borderRadius]
        }
        return {
          hero: box(document.querySelector('x-dc .halftone')), composer: box(document.querySelector('x-dc form')),
          header: box(document.querySelector('x-dc header')), panel: box(document.querySelector('[aria-label="Lienzo"]')),
        }
      })
      measurements[view] = boxes
      await page.screenshot({ path: resolve(output, name + '-' + view + '.png'), style: 'canvas[aria-hidden="true"] { visibility:hidden !important }' })
    }
    const mismatch = (actual, expected) => Math.max(...expected.map((value, i) => Math.abs(actual?.[i] - value)))
    const mobile = width === 390
    const faithful = mismatch(measurements.home.hero, hero) <= 1 && mismatch(measurements.home.composer, composer) <= 1 &&
      mismatch(measurements.chat.hero, mobile ? [10, 10, 370, 66] : [12, 12, 1416, 64]) <= 1 &&
      mismatch(measurements.chat.composer, mobile ? [12, 690, 366, 58] : [360, 820, 720, 60]) <= 1 &&
      mismatch(measurements['chat-canvas'].panel, mobile ? [0, 34, 390, 810] : [540, 92, 876, 788]) <= 1
    console.log(JSON.stringify({ name, matchesKeyGeometry: faithful, measurements }))
    assert(faithful, name + ' differs from key §§3–4 geometry')
    await page.close()
  }
} finally { await browser.close() }
