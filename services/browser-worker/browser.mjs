import { randomUUID } from 'node:crypto'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { chromium } from 'playwright'
import { allowed, fetchPage, Rejected } from './network.mjs'

function compact(value, max = 250) { return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max) }
const fieldsSelector = 'input:not([type=hidden]):not([type=password]):not([type=file]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]):not([type=image]):not([type=reset]), textarea'
const previewUrl = 'https://preview.nexo.invalid/'

export class BrowserSessions {
  #sessions = new Map()
  constructor({ hosts, writes = new Set(), sandbox = true, ttl = 600_000, fetcher = fetchPage }) {
    Object.assign(this, { hosts, writes, sandbox, ttl, fetcher })
  }
  get(id) {
    const session = this.#sessions.get(id)
    if (!session) throw new Rejected(404, 'Sesión de navegador inexistente o caducada.')
    return session
  }
  async inspect(html) {
    const id = randomUUID()
    try {
      const view = await this.create(id, previewUrl, html)
      if (!view.jpeg || !view.title || !view.text || view.fields.length || view.forms.length) {
        throw new Rejected(422, 'El entregable no se pudo verificar como página estática.')
      }
      return { title: view.title }
    } finally { await this.close(id) }
  }
  async create(id, target, html) {
    const url = html === undefined ? allowed(target, this.hosts) : new URL(previewUrl)
    if (this.#sessions.has(id)) return this.get(id).view
    if (this.#sessions.size >= 3) throw new Rejected(503, 'Navegadores ocupados.')
    const session = { id, busy: true, phase: 'agent', revision: 0, expiresAt: Date.now() + this.ttl, remaining: 50 }
    this.#sessions.set(id, session)
    try {
      session.home = await mkdtemp('/tmp/nexo-browser-')
      await chmod(session.home, 0o700)
      session.browser = await chromium.launch({
        chromiumSandbox: this.sandbox, timeout: 12000, executablePath: process.env.NEXO_CHROMIUM || undefined, args: ['--disable-quic', '--disable-background-networking'],
        env: { PATH: process.env.PATH, HOME: session.home, XDG_CONFIG_HOME: session.home, XDG_CACHE_HOME: session.home },
      })
      session.ctx = await session.browser.newContext({ viewport: { width: 960, height: 600 },
        acceptDownloads: false, serviceWorkers: 'block', javaScriptEnabled: false })
      await session.ctx.routeWebSocket('**/*', socket => socket.close())
      await session.ctx.route('**/*', async route => {
        try {
          const req = route.request()
          if (html !== undefined) {
            if (req.method() !== 'GET' || req.url() !== previewUrl || !req.isNavigationRequest()) return await route.abort()
            return await route.fulfill({ body: html, contentType: 'text/html; charset=utf-8',
              headers: { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'" } })
          }
          if (!['GET', 'HEAD'].includes(req.method()) || session.remaining-- <= 0) return await route.abort()
          const address = allowed(req.url(), this.hosts)
          if (address.search && req.isNavigationRequest()) return await route.abort()
          const response = await this.fetcher(address, { method: req.method() })
          await route.fulfill(response)
        } catch { await route.abort().catch(() => {}) }
      })
      session.page = await session.ctx.newPage()
      session.page.setDefaultTimeout(4000)
    session.timer = setTimeout(() => void this.close(id).catch(() => {}), this.ttl)
      session.timer.unref()
      await this.#navigate(session, url)
      return await this.#snapshot(session)
    } catch (err) {
      await this.close(id)
      if (err instanceof Rejected) throw err
      throw new Rejected(502, 'No se pudo abrir la página.')
    } finally { session.busy = false }
  }
  async #navigate(session, url) {
    if (url.search) throw new Rejected(403, 'La navegación con parámetros está deshabilitada.')
    const response = await session.page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 11000 }).catch(() => null)
    if (!response?.ok()) throw new Rejected(502, 'La página no se pudo leer.')
  }
  async #snapshot(session) {
    const { page } = session
    const structure = await page.evaluate(selector => ({
      title: document.title,
      text: document.body?.innerText ?? '',
      fields: [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length && !el.disabled && !el.readOnly)
        .slice(0, 24).map(el => ({ index: [...document.querySelectorAll(selector)].indexOf(el),
          label: el.labels?.[0]?.innerText || el.getAttribute('aria-label') || el.name || el.placeholder, type: el.type })),
      forms: [...document.forms].slice(0, 12).map((form, index) => ({ index, method: form.method, target: form.action })),
      links: [...document.querySelectorAll('a[href]')].filter(a => a.getClientRects().length && /^https?:/.test(a.href))
        .slice(0, 40).map(a => ({ text: a.innerText || a.getAttribute('aria-label') || '', href: a.href })),
    }), fieldsSelector)
    const screenshot = await page.screenshot({ type: 'jpeg', quality: 55, timeout: 5000,
      mask: [page.locator('input, textarea, select')], maskColor: '#e5e7eb' }).catch(() => null)
    return (session.view = {
      id: session.id, revision: ++session.revision, phase: session.phase, expiresAt: session.expiresAt,
      url: page.url(), title: compact(structure.title), text: compact(structure.text, 6000),
      fields: structure.fields.map(f => ({ ...f, label: compact(f.label, 100) })),
      forms: structure.forms.map(f => ({ ...f, target: f.target.slice(0, 800) })),
      links: structure.links.map(l => ({ text: compact(l.text, 80), href: l.href.slice(0, 300) })),
      ...(screenshot ? { jpeg: screenshot.toString('base64') } : {}),
      ...(session.pending ? { approval: session.pending.view } : {}),
      ...(session.effect ? { effect: session.effect } : {}),
      ...(session.summary ? { summary: session.summary } : {}),
    })
  }
  async action(id, actor, action) {
    const session = this.get(id)
    if (!session.view || session.busy || action.revision !== session.revision) throw new Rejected(409, 'La sesión cambió.')
    session.busy = true
    try {
      if (action.kind === 'take' && actor === 'user' && session.phase === 'agent') session.phase = 'manual'
      else if (action.kind === 'resume' && actor === 'user' && session.phase === 'manual') session.phase = 'agent'
      else if (action.kind === 'decision' && actor === 'user' && session.phase === 'approval') {
        const item = session.pending
        if (!item || item.view.id !== action.id) throw new Rejected(409, 'La aprobación ya no está pendiente.')
        delete session.pending
        session.phase = 'finished'
        session.effect = action.choice === 'reject' ? 'rechazado' : 'envío no confirmado'
        if (action.choice === 'approve') {
          try {
            const result = await this.fetcher(item.url, { method: 'POST', body: item.body })
            if (result.status >= 200 && result.status < 300) session.effect = 'enviado'
          } catch {}
        }
      } else {
        if (session.phase !== (actor === 'agent' ? 'agent' : 'manual')) throw new Rejected(409, 'El navegador no está bajo tu control.')
        if (action.kind === 'navigate' && actor === 'user') await this.#navigate(session, allowed(action.url, this.hosts))
        else if (action.kind === 'fill') {
          if (!session.view.fields.some(field => field.index === action.index)) throw new Rejected(400, 'Campo no disponible.')
          await session.page.locator(fieldsSelector).nth(action.index).fill(action.value)
        } else if (action.kind === 'prepare') {
          const descriptor = session.view.forms.find(form => form.index === action.index)
          if (!descriptor || descriptor.method !== 'post') throw new Rejected(403, 'Solo se admiten formularios POST explícitos.')
          const url = allowed(descriptor.target, this.hosts)
          if (url.search || !this.writes.has(url.origin + url.pathname)) throw new Rejected(403, 'Este destino no está autorizado para envíos.')
          const data = await session.page.locator('form').nth(action.index).evaluate(form =>
            [...form.elements].slice(0, 24).filter(el => el.name && !el.disabled && el.getClientRects().length &&
              ['text', 'email', 'tel', 'url', 'number', 'search', 'date', 'textarea'].includes(el.type))
              .flatMap(el => el.value ? [[el.name.slice(0, 120), el.value.slice(0, 1000)]] : []))
          if (!data.length) throw new Rejected(400, 'No hay valores visibles para enviar.')
          session.pending = { url, body: new URLSearchParams(data).toString(), view: {
            id: randomUUID(), target: url.href,
            fields: data.map(([key]) => key), risks: ['personal_data', 'irreversible', 'publication', 'cost'],
          } }
          session.phase = 'approval'
        } else if (action.kind === 'finish' && actor === 'agent') {
          session.summary = compact(action.summary, 1200)
          session.phase = 'finished'
        }
        else throw new Rejected(400, 'Acción no permitida.')
      }
      return await this.#snapshot(session)
    } finally { session.busy = false }
  }
  async close(id) {
    const session = this.#sessions.get(id)
    if (!session) return
    this.#sessions.delete(id)
    clearTimeout(session.timer)
    try { await session.browser?.close() } finally {
      if (session.home) await rm(session.home, { force: true, recursive: true })
    }
  }
}
