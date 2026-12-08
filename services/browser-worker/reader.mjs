import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { chromium } from 'playwright'
import { BrowserBudget, fetchPinned, publicTarget, Rejected } from './network.mjs'

/**
 * P09: lectura de páginas que se construyen con JavaScript. Solo lectura:
 * - el JavaScript de la página se ejecuta, pero toda petición pasa por aquí: solo GET/HEAD, solo HTTPS público
 *   (con DNS fijado por `fetchPinned`, que rechaza IP privadas), sin WebSocket, sin descargas, sin service workers;
 * - no se rellena ni se envía nada: se abre, se espera a que se pinte y se devuelve el texto visible;
 * - imágenes, vídeo y fuentes no se piden (no aportan texto y gastan red);
 * - cada lectura usa un Chromium nuevo con un perfil temporal que se borra al acabar.
 */
export const readLimits = { text: 150_000, requests: 300, bytes: 25 * 1024 * 1024, navigation: 15_000, settle: 5_000, total: 28_000 }
const skipped = new Set(['image', 'media', 'font', 'websocket', 'eventsource', 'manifest', 'ping'])

export class PageReader {
  #active = 0
  constructor({ sandbox = true, blocked = new Set(), fetcher = fetchPinned, max = 2,
    executablePath = process.env.NEXO_CHROMIUM || undefined } = {}) {
    Object.assign(this, { sandbox, blocked, fetcher, max, executablePath })
  }
  async read(target) {
    const url = publicTarget(target, this.blocked)
    if (this.#active >= this.max) throw new Rejected(503, 'Lectores ocupados.')
    this.#active++
    const budget = new BrowserBudget()
    budget.requests = readLimits.requests
    budget.bytes = readLimits.bytes
    const deadline = AbortSignal.timeout(readLimits.total)
    let home, browser
    const requests = { sent: 0, blocked: 0 }
    const prefetched = new Map()
    // Chromium no sigue una redirección servida con `fulfill`: se sigue aquí, revalidando cada salto.
    const follow = async (href, method = 'GET', headers = {}) => {
      let address = publicTarget(href, this.blocked)
      for (let hop = 0; hop <= 5; hop++) {
        requests.sent++
        const response = await this.fetcher(address, { method, headers, budget, signal: AbortSignal.any([deadline, AbortSignal.timeout(8_000)]) })
        const location = response.headers?.location
        if (![301, 302, 303, 307, 308].includes(response.status) || !location) return { url: address, response }
        address = publicTarget(new URL(location, address).href, this.blocked)
      }
      throw new Rejected(502, 'Demasiadas redirecciones.')
    }
    try {
      home = await mkdtemp('/tmp/nexo-reader-')
      await chmod(home, 0o700)
      browser = await chromium.launch({
        chromiumSandbox: this.sandbox, timeout: 12_000, executablePath: this.executablePath,
        args: ['--disable-quic', '--disable-background-networking'],
        env: { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home },
      })
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'es-ES', timezoneId: 'Europe/Madrid',
        javaScriptEnabled: true, acceptDownloads: false, serviceWorkers: 'block' })
      await ctx.routeWebSocket('**/*', socket => socket.close())
      await ctx.route('**/*', async route => {
        const req = route.request()
        try {
          if (!['GET', 'HEAD'].includes(req.method()) || skipped.has(req.resourceType())) throw new Rejected(403, 'Bloqueada.')
          const first = prefetched.get(req.url())
          prefetched.delete(req.url())
          const { response } = first ?? await follow(req.url(), req.method(), req.headers())
          await route.fulfill({ status: response.status, headers: response.headers, body: response.body })
        } catch {
          requests.blocked++
          await route.abort().catch(() => {})
        }
      })
      const page = await ctx.newPage()
      ctx.on('page', other => { if (other !== page) void other.close().catch(() => {}) })
      page.on('dialog', dialog => void dialog.dismiss().catch(() => {}))
      const start = await follow(url.href)
      prefetched.set(start.url.href, start)
      const response = await page.goto(start.url.href, { waitUntil: 'load', timeout: readLimits.navigation }).catch(() => null)
      if (!response) throw new Rejected(502, 'La página no se pudo abrir.')
      if (response.status() >= 400) throw new Rejected(502, 'La página respondió ' + response.status() + '.')
      await page.waitForLoadState('networkidle', { timeout: readLimits.settle }).catch(() => {})
      const view = await page.evaluate(() => ({ title: document.title, text: document.body?.innerText ?? '', url: location.href }))
      return {
        url: view.url.slice(0, 4096), status: response.status(),
        title: String(view.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 250),
        text: String(view.text).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, readLimits.text),
        requests,
      }
    } catch (error) {
      if (error instanceof Rejected) throw error
      throw new Rejected(502, 'No se pudo leer la página.')
    } finally {
      await browser?.close().catch(() => {})
      if (home) await rm(home, { force: true, recursive: true })
      this.#active--
    }
  }
}
