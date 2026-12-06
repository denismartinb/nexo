import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { utils } from 'playwright-core/lib/coreBundle'
import { installFixture, id } from './fixtures.mjs'

const [baseURL, output] = process.argv.slice(2)
assert(baseURL && output, 'Usage: node tests/visual/audit.mjs <local Brisa URL> <artboard output directory>')
const browser = await chromium.launch()
const comparePng = utils.getComparator('image/png')
const pixelmatchThreshold = 0.1
const budgetPercent = 0.5
const editorContent = {
  FocoZ3Brisa: [
    { reason: 'Herramientas del artboard y zoom en la cabecera', rect: [1032, 103, 319, 43] },
    { reason: 'Segunda línea del subtítulo del cartel', rect: [852, 588, 212, 31] },
  ],
  FocoZ3BrisaMovil: [
    { reason: 'Capas Fecha y lugar, Forma y Botón del artboard', rect: [154, 728, 222, 42] },
  ],
}
try {
  for (const [name, width, height] of [['FocoZ3Brisa', 1440, 900], ['FocoZ3BrisaMovil', 390, 844]]) {
    for (const dpr of [1, 2]) {
      const page = await browser.newPage({ baseURL, viewport: { width, height }, deviceScaleFactor: dpr, reducedMotion: 'reduce', timezoneId: 'UTC', colorScheme: 'light' })
      page.setDefaultTimeout(5000)
      await installFixture(page)
      for (const view of ['home', 'chat', 'chat-canvas']) {
        await page.goto(view === 'home' ? '/' : '/chat?m=' + id)
        await page.locator('form').first().waitFor()
        if (view === 'home') await page.getByRole('button', { name: 'Ventas online', exact: true }).filter({ visible: true }).waitFor()
        else await page.getByRole('button', { name: 'Abrir diseño' }).waitFor()
        if (view === 'chat-canvas') {
          await page.getByRole('button', { name: 'Abrir diseño' }).click()
          await page.getByRole('region', { name: 'Editor de diseño' }).waitFor()
        }
        await page.evaluate(() => document.fonts.ready.then(() => undefined))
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
        const exclusions = view === 'chat-canvas' ? editorContent[name] : []
        const { normalizedApp, maskedApp, ...differs } = await page.evaluate(async ([app, art, view, hero, composer, exclusions]) => {
          const pixels = async source => {
            const img = new Image()
            img.src = 'data:image/png;base64,' + source
            await img.decode()
            const canvas = document.createElement('canvas')
            Object.assign(canvas, { width: img.width, height: img.height })
            const context = canvas.getContext('2d')
            context.drawImage(img, 0, 0)
            return context.getImageData(0, 0, img.width, img.height)
          }
          const [a, b] = await Promise.all([pixels(app), pixels(art)])
          if (a.width !== b.width || a.height !== b.height) throw new Error('Capture dimensions differ')
          const { width, height } = a
          const mobile = width === 390
          const measure = ([x, y, w, h]) => {
            let distinct = 0, deltaOver8 = 0
            for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) {
              const i = (row * width + col) * 4
              const delta = Math.max(...[0, 1, 2].map(channel => Math.abs(a.data[i + channel] - b.data[i + channel])))
              if (delta) distinct++
              if (delta > 8) deltaOver8++
            }
            return { distinct: 100 * distinct / (w * h), deltaOver8: 100 * deltaOver8 / (w * h) }
          }
          const bands = view === 'home' ? (mobile ? [330, 454, 760] : [500, 625])
            : view === 'chat-canvas' ? (mobile ? [34, 100, 650] : [92, 149, 820])
              : mobile ? [76, 690, 760] : [76, 820]
          const regions = [0, ...bands].map((y, index) => [0, y, width, (bands[index] ?? height) - y])
          const result = { whole: measure([0, 0, width, height]), regions: regions.map(rect => ({ rect, ...measure(rect) })) }
          const encode = () => {
            const canvas = document.createElement('canvas')
            Object.assign(canvas, { width, height })
            canvas.getContext('2d').putImageData(a, 0, 0)
            return canvas.toDataURL().split(',')[1]
          }
          if (exclusions.length) {
            result.contentRegions = exclusions.map(region => ({ ...region, ...measure(region.rect) }))
            for (const { rect: [x, y, w, h] } of exclusions) for (let row = y; row < y + h; row++) {
              const i = (row * width + x) * 4
              a.data.set(b.data.subarray(i, i + 4 * w), i)
            }
            return { ...result, maskedApp: encode() }
          }
          if (!hero) return result
          const [x, y, w, h] = hero
          const [cx, cy, cw, ch] = composer
          let heroAntialiasPixels = 0
          for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) {
            if (col >= cx && col < cx + cw && row >= cy && row < cy + ch) continue
            const i = (row * width + col) * 4
            const delta = Math.max(...[0, 1, 2].map(channel => Math.abs(a.data[i + channel] - b.data[i + channel])))
            if (delta === 0 || delta > 8) continue
            a.data.set(b.data.subarray(i, i + 3), i)
            heroAntialiasPixels++
          }
          return { ...result, heroAntialiasPixels, normalizedApp: encode() }
        }, [actual.toString('base64'), expected.toString('base64'), view, observed.hero?.bounds, observed.composer.bounds, exclusions])
        const compare = (app, area) => {
          const comparison = comparePng(app, expected, { threshold: pixelmatchThreshold, maxDiffPixels: 0 })
          const count = comparison ? Number(comparison.errorMessage.match(/^(\d+) pixels /)?.[1]) : 0
          assert(Number.isInteger(count), comparison?.errorMessage)
          return { threshold: pixelmatchThreshold, count, percent: 100 * count / area }
        }
        const area = width * height
        const pixelmatch = compare(normalizedApp ? Buffer.from(normalizedApp, 'base64') : actual, area)
        const pixelmatchWithoutContent = maskedApp ? compare(Buffer.from(maskedApp, 'base64'),
          area - exclusions.reduce((sum, { rect: [, , w, h] }) => sum + w * h, 0)) : undefined
        const meetsBudget = pixelmatch.percent <= budgetPercent
        const meetsStrictBudget = differs.whole.distinct <= budgetPercent
        console.log(JSON.stringify({ name, view, ...differs, pixelmatch, pixelmatchWithoutContent, meetsBudget, meetsStrictBudget }))
        if (!meetsBudget) process.exitCode = 1
      }
      await page.close()
    }
  }
} finally { await browser.close() }
