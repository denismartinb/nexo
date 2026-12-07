import { createDecipheriv, createHash, createHmac, createPublicKey, diffieHellman, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, stat } from 'node:fs/promises'
import { basename, join, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, errors } from 'playwright'
import { BrowserBudget, BrowserStageError, fetchPinned, publicTarget, Rejected, reportBrowserFailure } from './network.mjs'

process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1'

const read = new Set(['GET', 'HEAD', 'OPTIONS'])
const redirects = new Set([301, 302, 303, 307, 308])
const text = (value, limit = 250) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit)
const accountControl = /(?<![\p{L}\p{N}])(?:[aá]rea (?:de )?clientes?|mi cuenta|mis cuentas|inici[ao]r? sesi[oó]n|acceso (?:a la cuenta|clientes)|my account|sign in|log in|login|connexion|mon compte)(?![\p{L}\p{N}])/iu
const registration = /(?<![\p{L}\p{N}])(?:registr\p{L}*|alta|crear (?:una )?cuenta|sign up|register)(?![\p{L}\p{N}])/iu
const menuControl = /(?<![\p{L}\p{N}])(?:men[uú]|navegaci[oó]n|navigation)(?![\p{L}\p{N}])/iu
const safeUrl = (value, origin = false) => {
  try {
    const url = new URL(value)
    return url.origin === 'null' ? '' : origin ? url.origin : url.origin + url.pathname
  }
  catch { return '' }
}
const input = 'input,textarea,select,[contenteditable],[role=textbox]'
const jpegHash = buffer => createHash('sha256').update(buffer).digest('hex')
const otpTtl = 120_000
const credentialTtl = 3_600_000
const visibleField = input => input.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
  input.getBoundingClientRect().width > 0 && input.getBoundingClientRect().height > 0
const otpContext = (uid, session, { id, origin, revision, fieldRef, expiresAt }) =>
  [id, origin, uid, session, revision, fieldRef, expiresAt, 'otp']

function samlReturn(credential, req, url, body) {
  if (!credential.recipientOrigin || !credential.nativePost || credential.returned ||
      url.origin !== credential.origin || !req.isNavigationRequest() || req.resourceType() !== 'document' ||
      safeUrl(req.frame().url(), true) !== credential.recipientOrigin ||
      req.headers().origin !== credential.recipientOrigin || !body || body.length > 256 * 1024 ||
      req.headers()['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') return false
  const fields = new URLSearchParams(body.toString('utf8'))
  const assertions = fields.getAll('SAMLResponse')
  return assertions.length === 1 && /^[A-Za-z0-9+/]+={0,2}$/.test(assertions[0]) &&
    [...fields.keys()].every(key => ['SAMLResponse', 'RelayState', 'service'].includes(key)) &&
    ['RelayState', 'service'].every(key => fields.getAll(key).length <= 1)
}

export class FullSession {
  phase = 'agent'
  revision = 1
  frameSequence = 0
  budget = new BrowserBudget()
  tabs = new Map()
  downloads = new Map()
  refs = new Set()
  blockedRequests = new Set()
  captureOutcomes = new Set()
  manualNavigationLogs = 0
  constructor({ id, user, work = '/work', blocked, artifacts, sandbox = true, fetcher = fetchPinned,
    idle = 900_000, onClose = () => {} }) {
    Object.assign(this, { id, user, work, blocked, artifacts, sandbox, fetcher, idle, onClose })
  }
  touch() {
    this.idleUntil = Date.now() + this.idle
    this.scheduleExpiry()
  }
  scheduleExpiry() {
    clearTimeout(this.expiry)
    if (this.closing) return
    this.expiresAt = Math.max(this.idleUntil, this.pending?.expiresAt ?? 0,
      this.credentialRequest?.holdUntil ?? this.credentialRequest?.expiresAt ?? 0)
    this.expiry = setTimeout(() => void this.close().catch(() => {}), Math.max(0, this.expiresAt - Date.now())).unref()
  }
  async open(target) {
    let url
    try { url = publicTarget(target, this.blocked) }
    catch (error) { reportBrowserFailure('preflight', error); throw error }
    this.touch()
    let stage = 'preflight'
    try {
      this.home = await mkdtemp('/tmp/nexo-full-browser-')
      const downloadsPath = join(this.work, 'downloads')
      await mkdir(downloadsPath, { recursive: true, mode: 0o700 })
      stage = 'read_profile'
      const storageState = await this.artifacts?.load(this.user)
      stage = 'browser_launch'
      this.browser = await chromium.launch({
        chromiumSandbox: this.sandbox, timeout: 12_000, downloadsPath,
        proxy: { server: 'http://127.0.0.1:1', bypass: '<-loopback>' },
        args: ['--disable-quic', '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND',
          '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
        env: { PATH: process.env.PATH, HOME: this.home, XDG_CONFIG_HOME: this.home, XDG_CACHE_HOME: this.home },
      })
      this.context = await this.browser.newContext({ viewport: { width: 960, height: 600 }, acceptDownloads: true,
        serviceWorkers: 'block', javaScriptEnabled: true, storageState })
      await this.context.routeWebSocket('**/*', socket => socket.close())
      await this.context.route('**/*', route => this.route(route))
      this.context.on('page', page => this.addTab(page))
      this.page = await this.context.newPage()
      stage = 'navigate'
      await this.run(() => this.goto(url.href))
      stage = 'screenshot'
      await this.capture(true)
      this.timer = setInterval(() => {
        if (!this.busy && this.phase !== 'finished') void this.capture().catch(() => {})
      }, 500).unref()
      return this.view()
    } catch (error) {
      reportBrowserFailure(stage, error)
      await this.close({ save: false }).catch(() => {})
      throw error
    }
  }
  addTab(page) {
    const key = randomUUID()
    this.tabs.set(key, page)
    page.setDefaultTimeout(3500)
    if (this.tabs.size > 12) { void page.close().catch(() => {}); return }
    page.on('framenavigated', frame => {
      if (page === this.page && frame === page.mainFrame()) {
        this.captureTimeouts = 0
        this.captureOutcomes.clear()
        if (this.manualRedirect?.page === page && frame.url() !== this.manualRedirect.from)
          delete this.manualRedirect
        this.refs.clear()
        this.revision++
        if (this.phase === 'manual') {
          this.logManualNavigation('committed', frame.url())
          if (!this.busy) void this.capture(true).catch(() => {})
        }
      }
    })
    page.on('load', () => {
      if (!this.busy && page === this.page && this.phase === 'manual') void this.capture(true).catch(() => {})
    })
    page.on('close', () => {
      this.tabs.delete(key)
      if (page === this.page) this.page = [...this.tabs.values()].at(-1)
    })
    page.on('download', download => {
      if (this.credentialValues) { void download.cancel().catch(() => {}); return }
      const id = randomUUID()
      const name = basename(download.suggestedFilename()).replace(/[^\w.-]/g, '_').slice(0, 100)
      const path = join(this.work, 'downloads', id + '-' + name)
      void download.saveAs(path).then(() => this.downloads.set(id, { id, name, path })).catch(() => {})
    })
  }
  logManualNavigation(outcome, url, status, click) {
    if (this.manualNavigationLogs >= 80) return
    this.manualNavigationLogs++
    console.info(JSON.stringify({ event: 'browser.manual_navigation', outcome,
      origin: this.externalText(safeUrl(url, true)), ...(status === undefined ? {} : { status }), ...click }))
  }
  async route(route) {
    const req = route.request()
    const address = req.url()
    const type = req.resourceType()
    let manual = false
    if (this.phase === 'manual' && req.isNavigationRequest()) {
      try { manual = req.frame() === this.page?.mainFrame() } catch {}
    }
    const abort = reason => {
      const origin = this.externalText(safeUrl(address, true))
      if (manual) {
        delete this.manualRedirect
        this.logManualNavigation(reason, address)
      }
      const key = JSON.stringify({ event: 'browser.request_blocked', type, origin, reason })
      if (this.blockedRequests.size < 80 && !this.blockedRequests.has(key)) {
        this.blockedRequests.add(key)
        console.info(key)
      }
      return route.abort().catch(() => {})
    }
    let reason = 'destination_policy'
    try {
      if (this.protectedPage) return await abort('protected_page')
      let url = publicTarget(address, this.blocked)
      let method = req.method()
      let body = req.postDataBuffer()
      if (type === 'ping' || type === 'beacon') return await abort('beacon')
      const credential = this.credentialNavigation
      let credentialResponse = false
      if (credential) {
        if (url.origin !== credential.origin && (!credential.submitting || url.origin !== credential.recipientOrigin ||
            req.frame() !== credential.page.mainFrame())) return await abort('credential_scope')
        if (!read.has(method)) {
          if (!credential.submitting || req.frame() !== credential.page.mainFrame() ||
              method !== 'POST') return await abort('credential_scope')
          let stage
          if (!credential.sent && url.href === credential.target) {
            credential.sent = true
            credential.nativePost = req.isNavigationRequest()
            stage = 'post'
          } else if (samlReturn(credential, req, url, body)) {
            credential.returned = true
            delete credential.status
            delete credential.resultDocument
            stage = 'saml_return'
          } else return await abort('credential_scope')
          credentialResponse = true
          console.info(JSON.stringify({ event: 'browser.credential_submit', stage, type }))
        }
        if (credential.sent && req.isNavigationRequest() && req.frame() === credential.page.mainFrame())
          credentialResponse = true
      }
      reason = 'network_error'
      const headers = await req.allHeaders()
      if (body && body.length > 24 * 1024 * 1024) return await abort('body_limit')
      for (let hop = 0; hop <= 8; hop++) {
        const response = await this.fetcher(url, { method, headers, body, budget: this.budget })
        if (manual) this.logManualNavigation('response', url.href, response.status)
        if (!redirects.has(response.status) || !response.headers.location) {
          if (manual && response.status >= 200 && response.status < 300 && !response.body?.length)
            this.logManualNavigation('empty_document', url.href, response.status, { refresh: !!response.headers.refresh })
          if (credentialResponse) {
            credential.status = response.status
            if (req.isNavigationRequest()) {
              credential.resultDocument = req.url()
              if (response.status >= 200 && response.status < 300 && url.origin === credential.origin &&
                  safeUrl(url.href) !== credential.loginPage && safeUrl(url.href) !== safeUrl(credential.target) &&
                  (method === 'GET' || credential.returned)) credential.finalDocument = req.url()
              else delete credential.finalDocument
            }
          }
          if (req.isNavigationRequest() && response.status >= 400)
            reportBrowserFailure('navigate', { status: response.status })
          return await route.fulfill(response)
        }
        reason = 'redirect_policy'
        const next = publicTarget(new URL(response.headers.location, url).href, this.blocked)
        if (credential && next.origin !== credential.origin &&
            (!credential.submitting || next.origin !== credential.recipientOrigin || req.frame() !== credential.page.mainFrame())) {
          if (credentialResponse) credential.blocked = true
          return await abort('credential_scope')
        }
        if (response.status === 303 || ([301, 302].includes(response.status) && method === 'POST')) {
          method = 'GET'; body = null; delete headers['content-type']
        }
        if (req.isNavigationRequest() && method === 'GET') {
          // A browser redirect would skip Playwright's route on the next hop.
          // Refresh starts a new, intercepted navigation and lets Chromium apply Set-Cookie.
          if (next.href === url.href) return await abort('redirect_limit')
          const hopBudget = this.navigationHops ?? 0
          if (hopBudget >= 8) return await abort('redirect_limit')
          this.navigationHops = hopBudget + 1
          if (manual) this.manualRedirect = { page: req.frame().page(), from: req.url(), until: Date.now() + 12_000 }
          return await route.fulfill({ status: 200, body: '', headers: {
            'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'",
            ...(response.headers['set-cookie'] ? { 'set-cookie': response.headers['set-cookie'] } : {}),
            refresh: '0;url=' + next.href,
          } })
        }
        // Do not fulfill a cross-origin response under the original URL's origin.
        if (next.origin !== url.origin || !read.has(method)) {
          if (credentialResponse) credential.blocked = true
          return await abort('redirect_policy')
        }
        url = next
        reason = 'network_error'
      }
      await abort('redirect_limit')
    } catch { await abort(reason) }
  }
  ask(details, sessionEligible = false) {
    if (this.pending || this.closing || this.phase !== 'agent') return Promise.resolve(false)
    const origin = safeUrl(this.page?.url(), true)
    const scope = origin && origin === safeUrl(details.target, true) ? origin : undefined
    if (sessionEligible && scope && this.approvedOrigin === scope) return Promise.resolve(true)
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        if (this.pending?.resolve === done) {
          delete this.pending
          this.revision++
          done(false)
          this.scheduleExpiry()
        }
      }, 180_000).unref()
      const done = approved => { clearTimeout(timer); resolve(approved) }
      this.pending = { ...details, scope, id: randomUUID(), expiresAt: Date.now() + 180_000, resolve: done, operation: this.operation }
      this.scheduleExpiry()
      this.revision++
      this.notifyPending?.()
    })
  }
  async run(action) {
    let notify
    const pending = new Promise(resolve => { notify = resolve })
    this.notifyPending = notify
    let stopped = false
    const operation = Promise.resolve().then(action).finally(() => { stopped = true })
    this.operation = operation
    try { await Promise.race([operation, pending]); if (!stopped) void operation.catch(() => {}) }
    finally { if (this.notifyPending === notify) delete this.notifyPending }
  }
  async goto(address) {
    this.navigationHops = 0
    delete this.manualRedirect
    const response = await this.page.goto(publicTarget(address, this.blocked).href, { waitUntil: 'domcontentloaded', timeout: 12_000 })
    if (response && !response.ok()) throw new Rejected(502, 'No se pudo leer la página.')
    if (response?.headers().refresh) {
      await this.page.waitForURL(url => url.href !== response.url(), { waitUntil: 'domcontentloaded', timeout: 8000 })
    }
  }
  async capture(force = false) {
    const redirecting = () => this.phase === 'manual' && this.manualRedirect &&
      this.manualRedirect.page === this.page && this.manualRedirect.until > Date.now()
    if (!this.page || this.closing || this.credentialRequest || this.protectedPage || redirecting() || this.capturing ||
        (!force && Date.now() - (this.capturedAt ?? 0) < 500)) return
    this.capturing = true
    const page = this.page
    const manual = this.phase === 'manual'
    const secrets = [...this.credentialValues ?? []]
    const revision = this.revision
    try {
      const timeout = manual ? 3000 * (1 + Math.min(this.captureTimeouts ?? 0, 2)) : 3000
      const options = { type: 'jpeg', quality: 55, timeout, maskColor: '#e5e7eb' }
      const jpeg = secrets.length ? await this.captureProtected(page, secrets, options) :
        await page.screenshot({ ...options, mask: page.frames().map(frame => frame.locator(input)) })
      this.capturedAt = Date.now()
      if (!jpeg) return
      const hash = jpegHash(jpeg)
      const url = this.externalUrl(page.url())
      const current = () => !this.closing && !this.protectedPage && !this.credentialRequest && !redirecting() && secrets.length === (this.credentialValues?.size ?? 0) &&
        manual === (this.phase === 'manual') && page === this.page && revision === this.revision
      const title = manual ? 'Control manual' : this.externalText(await page.title())
      if (!current()) return
      if (this.frame?.hash === hash && this.frame.url === url && this.frame.title === title &&
          this.frame.manual === manual) {
        if (manual) this.logCaptureOutcome('unchanged')
        return
      }
      this.captureTimeouts = 0
      this.frame = { hash, url, title, manual, jpeg: jpeg.toString('base64') }
      this.frameSequence++
      if (manual) this.logManualNavigation('captured', url)
      void this.archiveFrame()
    } catch (error) {
      if (error?.name !== 'TimeoutError' && !(error instanceof BrowserStageError && error.category === 'timeout')) throw error
      if (manual && page === this.page && revision === this.revision)
        this.captureTimeouts = (this.captureTimeouts ?? 0) + 1
      reportBrowserFailure('screenshot', error)
    } finally { this.capturing = false }
  }
  logCaptureOutcome(outcome) {
    if (this.captureOutcomes.has(outcome)) return
    this.captureOutcomes.add(outcome)
    console.info(JSON.stringify({ event: 'browser.capture', outcome }))
  }
  async archiveFrame() {
    if (!this.artifacts?.frame || this.archiving || this.closing || !this.frame) return
    this.archiving = true
    const frame = this.frame
    try { frame.reference = await this.artifacts.frame(this.id, this.user, Buffer.from(frame.jpeg, 'base64')) }
    catch (error) { reportBrowserFailure('upload', error) }
    finally {
      this.archiving = false
      if (frame !== this.frame) void this.archiveFrame()
    }
  }
  async captureProtected(page, secrets, options) {
    const opaque = 'iframe,frame,object,embed,canvas,video,img,svg'
    try {
      if (secrets.some(secret => !secret.trim())) throw new Error()
      const inspection = new AbortController()
      const canMask = await Promise.race([
        this.canMaskProtectedPage(page, inspection.signal),
        delay(options.timeout, undefined, { signal: inspection.signal, ref: false }).then(() => {
          throw new BrowserStageError('screenshot_inspection', new errors.TimeoutError('Inspección de captura agotada.'), 'timeout')
        }),
      ]).finally(() => inspection.abort())
      if (!canMask) {
        this.logCaptureOutcome('closed_shadow')
        return undefined
      }
      const mask = [page.locator(input + ',' + opaque),
        ...secrets.map(secret => page.getByText(secret.trim().replace(/\s+/g, ' ')))]
      return await page.screenshot({ ...options, mask, animations: 'disabled',
        style: '* { background-image: none !important; list-style-image: none !important } iframe,frame,object,embed { opacity: 0 !important } *::before, *::after { visibility: hidden !important } *::marker { content: normal !important }' })
    } catch (error) {
      if (error?.name === 'TimeoutError' || error instanceof BrowserStageError) throw error
      this.logCaptureOutcome('protected_capture_unavailable')
      return undefined
    }
  }
  async canMaskProtectedPage(page, signal) {
    const cdp = await this.context.newCDPSession(page)
    const detach = () => cdp.detach().catch(() => {})
    signal.addEventListener('abort', detach, { once: true })
    try {
      if (signal.aborted) return false
      const { documents, strings } = await cdp.send('DOMSnapshot.captureSnapshot', { computedStyles: [] })
      return !documents.some(doc => doc.nodes.shadowRootType?.value.some(index => strings[index] === 'closed'))
    } finally {
      signal.removeEventListener('abort', detach)
      await detach()
    }
  }
  rememberCredential(value) {
    this.credentialValues ??= new Set()
    this.credentialValues.add(value)
    if (!this.credentialKey) this.credentialKey = randomBytes(32)
    this.credentialKeyExpiresAt = Date.now() + 900_000
    clearTimeout(this.credentialKeyExpiry)
    this.credentialKeyExpiry = setTimeout(() => {
      this.credentialKey.fill(0)
      delete this.credentialKey
    }, 900_000).unref()
    delete this.frame
  }
  redactCredentialText(values) {
    if (!this.credentialKey || Date.now() >= this.credentialKeyExpiresAt || this.credentialValues.size > 16)
      throw new Rejected(404, 'Protección no disponible.')
    const digest = value => createHmac('sha256', this.credentialKey).update(value).digest('base64url')
    const matches = new Set([...this.credentialValues].map(digest))
    const lengths = [...new Set([...this.credentialValues].map(value => value.length))].sort((a, b) => b - a)
    let remaining = 262_144
    return values.map(text => {
      remaining -= text.length * lengths.length
      if (remaining < 0 && text) return '••••'
      let start = 0, result = ''
      for (let offset = 0; offset < text.length;) {
        const length = lengths.find(n => offset + n <= text.length && matches.has(digest(text.slice(offset, offset + n))))
        if (!length) { offset++; continue }
        result += text.slice(start, offset) + '••••'
        start = offset += length
      }
      return result + text.slice(start)
    })
  }
  redact(value) {
    for (const secret of [...this.credentialValues ?? []].sort((a, b) => b.length - a.length)) value = value.replaceAll(secret, '••••')
    return value
  }
  externalText(value, limit) {
    return text(this.redact(String(value ?? '')), limit)
  }
  externalUrl(value) {
    const url = safeUrl(value)
    if (!url) return url
    const decoded = url.replace(/(?:%[0-9a-f]{2})+/gi, encoded => {
      try { return decodeURIComponent(encoded) } catch { return encoded }
    })
    return this.redact(url) === url && this.redact(decoded) === decoded ? url : this.redact(decoded)
  }
  view(agent = false) {
    const { jpeg, reference, title, url, manual } = this.frame ?? {}
    const { resolve: _resolve, operation: _operation, scope, ...approval } = this.pending ?? {}
    const phase = this.pending ? 'approval' : this.phase
    const credential = this.credentialRequest
    return { id: this.id, revision: this.revision, frameSequence: this.frameSequence, phase, expiresAt: this.expiresAt,
      title: this.protectedPage ? '' : title ?? '', url: this.protectedPage ? '' : url ?? '', width: 960, height: 600,
      ...(this.loginCheck && !this.closing ? { verifyingLogin: true } : {}),
      ...(jpeg && !credential && !this.protectedPage && (!agent || this.phase === 'agent' && !manual) ? { jpeg } : {}),
      ...(reference && !agent && !credential && !this.protectedPage ? { reference } : {}),
      ...(credential ? { credential: { id: credential.id, origin: credential.origin, publicKey: credential.publicKey,
        ...(agent && !credential.fieldRef ? { recoveryUrl: this.externalUrl(safeUrl(credential.source)) } : {}),
        ...(credential.recipientOrigin ? { recipientOrigin: credential.recipientOrigin } : {}),
        ...(credential.fieldRef ? { fieldRef: credential.fieldRef, expiresAt: credential.expiresAt } : {}) } } : {}),
      ...(!agent ? { manualControl: this.phase === 'manual', sessionApproval: this.approvedOrigin,
        ...(this.phase === 'manual' && this.navigationError ? { navigationError: this.navigationError } : {}),
        ...(approval.id ? { approval: { ...approval, canApproveAll: !!scope && scope !== this.approvedOrigin } } : {}) } : {}),
      ...(this.reason && !agent ? { reason: this.reason } : {}),
      ...(this.credentialResult && !agent ? { credentialResult: this.credentialResult } : {}),
      ...(this.summary ? { summary: this.redact(this.summary) } : {}),
    }
  }
  async observe() {
    if (this.phase !== 'agent' || this.pending || this.busy || this.protectedPage || !this.page) return this.view(true)
    await this.capture()
    if (this.phase !== 'agent' || this.pending || this.busy) return this.view(true)
    const revision = this.revision
    const cdp = await this.context.newCDPSession(this.page)
    try {
      const { nodes } = await cdp.send('Accessibility.getFullAXTree')
      if (this.phase !== 'agent' || this.pending || this.busy || revision !== this.revision) return this.view(true)
      const levels = new Map(), headers = new Set()
      const fieldDescendants = new Set()
      this.refs.clear()
      const tree = [], candidates = [], controls = [], accountControls = []
      let size = 0, controlSize = 0
      for (const node of nodes) {
        const depth = levels.get(node.parentId) ?? 0
        if (fieldDescendants.has(node.parentId)) {
          fieldDescendants.add(node.nodeId)
          continue
        }
        levels.set(node.nodeId, depth + Number(!node.ignored))
        if (node.role?.value === 'banner' || headers.has(node.parentId)) headers.add(node.nodeId)
        if (['textbox', 'searchbox'].includes(node.role?.value)) fieldDescendants.add(node.nodeId)
        if (node.ignored || node.role?.value === 'InlineTextBox') continue
        const ref = node.backendDOMNodeId
        const filled = ['textbox', 'searchbox'].includes(node.role?.value) && node.value?.value
        const name = this.externalText(node.name?.value, 180)
        const role = node.role?.value
        const line = ' '.repeat(Math.min(depth, 10)) + role + ' ' + name +
          (ref ? ' [ref=' + ref + ']' : '') + (filled ? ' [campo relleno; valor oculto]' : '')
        if (ref && ['link', 'button', 'menuitem', 'DisclosureTriangle'].includes(role)) {
          const header = headers.has(node.nodeId)
          const opensMenu = node.properties?.some(({ name, value }) =>
            name === 'expanded' || name === 'hasPopup' && value.value === 'menu')
          const kind = accountControl.test(name) ? registration.test(name) ? 'registration' : opensMenu ? 'menu' : 'access'
            : header && (opensMenu || menuControl.test(name)) ? 'menu' : undefined
          if (kind) candidates.push({ kind, ref, name, header, line: line.trimStart() })
        }
        if (size + line.length + 1 <= 8500) {
          size += line.length + 1
          if (ref) this.refs.add(ref)
          tree.push(line)
        }
      }
      for (const [kind, limit] of [['access', 4], ['menu', 2], ['registration', 2]]) {
        const group = candidates.filter(candidate => candidate.kind === kind).sort((a, b) => Number(b.header) - Number(a.header))
        const seen = new Set()
        let count = 0
        for (const { ref, name, header, line } of group.slice(0, 16)) {
          if (seen.has(ref)) continue
          seen.add(ref)
          const shown = await cdp.send('DOM.resolveNode', { backendNodeId: ref }).then(({ object }) =>
            cdp.send('Runtime.callFunctionOn', { objectId: object.objectId, returnByValue: true,
              functionDeclaration: `function() { return (${visibleField})(this) }` }))
            .then(({ result }) => result.value === true).catch(() => false)
          if (!shown) continue
          accountControls.push({ kind, ref, name, header })
          if (!this.refs.has(ref) && controlSize + line.length + 1 <= 900) {
            controlSize += line.length + 1
            controls.push(line)
          }
          this.refs.add(ref)
          if (++count === limit) break
        }
      }
      const tabs = await Promise.all([...this.tabs].map(async ([id, page]) => ({ id, url: this.externalUrl(page.url()), title: this.externalText(await page.title().catch(() => '')) })))
      if (this.phase !== 'agent' || this.pending || this.busy || revision !== this.revision) return this.view(true)
      return { ...this.view(true), tree: this.redact([...tree, ...controls].join('\n')), tabs, accountControls,
        downloads: this.credentialValues ? [] : [...this.downloads.values()] }
    } finally { await cdp.detach().catch(() => {}) }
  }
  async element(ref, callback) {
    if (!Number.isSafeInteger(ref) || !this.refs.has(ref)) throw new Rejected(409, 'Referencia de página no vigente.')
    const cdp = await this.context.newCDPSession(this.page)
    try { return await callback(cdp, { backendNodeId: ref }) }
    finally { await cdp.detach().catch(() => {}) }
  }
  async coordinates(cdp, node) {
    await cdp.send('DOM.scrollIntoViewIfNeeded', node)
    const { model: { border } } = await cdp.send('DOM.getBoxModel', node)
    return [Math.round((border[0] + border[4]) / 2), Math.round((border[1] + border[5]) / 2)]
  }
  async describeAt(x, y) {
    return this.page.evaluate(({ x, y }) => {
      const hit = document.elementFromPoint(x, y)
      const target = hit?.closest('button,a,input,select,textarea,[role=button],[contenteditable]') ?? hit
      const form = target?.form ?? target?.closest('form')
      const editable = !!target && target.matches('textarea,select,[contenteditable],input:not([type=button]):not([type=submit]):not([type=image]):not([type=reset]):not([type=file])')
      return { editable, navigation: target?.matches('a[href]') && !form && !target.hasAttribute('download'),
        label: target?.getAttribute('aria-label') || target?.innerText || target?.getAttribute('value') || target?.tagName,
        target: form?.action || target?.href || location.href,
        fields: form && !editable ? [...form.elements].slice(0, 20).filter(el => el.name && !el.disabled).map(el => ({
          name: el.name,
          value: ['password', 'hidden', 'file'].includes(el.type) || /pass|pwd|secret|token|auth|csrf|otp|card|cvc|cvv|iban/i.test(el.name) ? '••••' : el.value,
        })) : [] }
    }, { x, y })
  }
  async click(x, y) {
    const page = this.page, source = page.url()
    const details = await this.describeAt(x, y)
    const approval = details.editable ? undefined : await this.ask({ label: this.externalText(details.label), target: this.externalUrl(details.target),
      fields: details.fields.map(field => ({ name: this.externalText(field.name, 80), value: this.externalText(field.value, 160) })) },
    details.navigation)
    if (!details.editable && !approval) return
    // A pending page can change while the user is deciding; don't click a different target.
    const current = await this.describeAt(x, y)
    if (page !== this.page || source !== page.url() || JSON.stringify(details) !== JSON.stringify(current))
      throw new Rejected(409, 'La página cambió antes de ejecutar el clic.')
    await page.mouse.click(x, y)
  }
  async press(key, actor) {
    if (!/^(?:[A-Za-z0-9]|Enter|Tab|Escape|Backspace|Delete|Arrow(Up|Down|Left|Right)|Space|Home|End|PageUp|PageDown|Shift\+Tab)$/.test(key)) {
      throw new Rejected(400, 'Tecla no admitida.')
    }
    if (actor === 'agent' && ['Enter', 'Space'].includes(key) &&
        !await this.ask({ label: key, target: safeUrl(this.page.url()), fields: [] })) return
    await this.page.keyboard.press(key)
  }
  async credentialForm(ref) {
    const page = this.page
    const source = publicTarget(page.url(), this.blocked)
    const unsupported = (reason, target) => {
      console.info(JSON.stringify({ event: 'browser.credential_form_unsupported', reason,
        origin: this.externalText(source.origin), ...(target ? { targetOrigin: this.externalText(target.origin) } : {}) }))
      return new Rejected(422, 'Este sitio necesita que tomes el control.')
    }
    if (source.hostname.endsWith('.') || source.origin.length > 300 || source.hostname.endsWith('.home.arpa'))
      throw unsupported('source_policy')
    const form = await this.element(ref, async (cdp, node) => {
      const { object } = await cdp.send('DOM.resolveNode', node)
      const { result } = await cdp.send('Runtime.callFunctionOn', { objectId: object.objectId, returnByValue: true,
        functionDeclaration: `function () {
          const form = this.form
          if (!(this instanceof HTMLInputElement) || this.type !== 'password' || !this.name || this.disabled || this.readOnly ||
              !form || form.method !== 'post' || form.enctype !== 'application/x-www-form-urlencoded' ||
              this.ownerDocument !== document || window !== window.top) return null
          const controls = Array.from(form.elements).filter(input => input.name && !input.matches(':disabled'))
          if (controls.length > 24 || controls.filter(input => input.type === 'password').length !== 1) return null
          const usernames = controls.filter(input => ['email', 'text'].includes(input.type) && !input.readOnly)
          const hints = usernames.filter(input => input.autocomplete === 'username')
          const username = (hints.length === 1 ? hints[0] : usernames.length === 1 ? usernames[0] : undefined)?.name
          const hidden = controls.filter(input => input.type === 'hidden').map(input => input.name)
          if (!this.getClientRects().length || (!username && usernames.length) || username === this.name ||
              hidden.some(name => name === this.name || name === username)) return null
          const submit = Array.from(form.elements).filter(control =>
            control.type === 'submit' && !control.matches(':disabled') && control.getClientRects().length)
          if (submit.length !== 1 || form.target && form.target !== '_self' ||
              ['formaction', 'formmethod', 'formenctype', 'formtarget'].some(name => submit[0].hasAttribute(name))) return null
          return { target: form.action, password: this.name, username, hidden,
            formIndex: Array.from(document.forms).indexOf(form) }
        }`,
      })
      return result.value
    }).catch(() => undefined)
    if (!form) throw unsupported('form_structure')
    let target
    try { target = publicTarget(form.target, this.blocked) }
    catch { throw unsupported('target_policy') }
    if (target.hostname.endsWith('.') || target.origin.length > 300 || target.hostname.endsWith('.home.arpa'))
      throw unsupported('target_policy', target)
    if (target.hash || page !== this.page || page.url() !== source.href ||
        Buffer.byteLength(JSON.stringify(form)) > 16_384) throw unsupported('form_binding')
    return { form, target, source }
  }
  async requestCredential(ref, expected) {
    const { form, source, target } = await this.credentialForm(ref)
    if (expected && (safeUrl(source.href) !== expected.url || target.origin !== (expected.recipientOrigin ?? expected.origin)))
      throw new Rejected(422, 'El formulario cambió de página o destino.')
    const { privateKey, publicKey } = generateKeyPairSync('x25519')
    this.credentialRequest = { id: randomUUID(), origin: source.origin, source: source.href, ref,
      holdUntil: Date.now() + credentialTtl,
      ...(target.origin !== source.origin ? { recipientOrigin: target.origin } : {}),
      digest: jpegHash(JSON.stringify(form)), privateKey, publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url') }
    this.phase = 'manual'
    this.scheduleExpiry()
  }
  async recoverCredential(action) {
    if (this.pending || this.credentialRequest || !['agent', 'manual'].includes(this.phase))
      throw new Rejected(409, 'Ya hay una solicitud pendiente.')
    const { origin, recipientOrigin } = action
    const source = publicTarget(action.url, this.blocked)
    if (source.origin !== origin || source.search || source.hash)
      throw new Rejected(422, 'No se puede recuperar esta página.')
    await this.goto(source.href)
    if (safeUrl(this.page.url()) !== source.href) throw new Rejected(422, 'La página de inicio de sesión cambió.')
    const cdp = await this.context.newCDPSession(this.page)
    let ref
    try {
      const { root } = await cdp.send('DOM.getDocument')
      const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type=password]' })
      if (nodeIds.length !== 1) throw new Rejected(422, 'No se puede identificar el formulario.')
      const { node } = await cdp.send('DOM.describeNode', { nodeId: nodeIds[0] })
      ref = node.backendNodeId
      this.refs.clear()
      this.refs.add(ref)
    } finally { await cdp.detach().catch(() => {}) }
    await this.requestCredential(ref, { url: source.href, origin, recipientOrigin })
  }
  decryptCredential(box, { privateKey, id, origin }, context = [id, origin]) {
    try {
      const publicKey = createPublicKey({ key: Buffer.from(box.publicKey, 'base64url'), type: 'spki', format: 'der' })
      const key = diffieHellman({ privateKey, publicKey })
      try {
        const cipher = createDecipheriv('aes-256-gcm', key, Buffer.from(box.nonce, 'base64'))
        cipher.setAAD(Buffer.from(JSON.stringify(context)))
        cipher.setAuthTag(Buffer.from(box.tag, 'base64'))
        const payload = Buffer.concat([cipher.update(Buffer.from(box.ciphertext, 'base64')), cipher.final()])
        try { return JSON.parse(payload.toString('utf8')) }
        finally { payload.fill(0) }
      } finally { key.fill(0) }
    } catch { throw new Rejected(422, 'No se pudo abrir la credencial.') }
  }
  async showCredentialPage(target, response) {
    const page = this.page
    const serve = async route => {
      const req = route.request()
      if (req.url() !== target.href || !req.isNavigationRequest() || req.frame() !== page.mainFrame()) return route.abort()
      await route.fulfill({ status: 200, body: response.body, headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': "default-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-same-origin",
        ...(response.headers['set-cookie'] ? { 'set-cookie': response.headers['set-cookie'] } : {}),
      } })
    }
    await page.route('**/*', serve, { times: 1 })
    try { await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 3500 }) }
    finally { await page.unroute('**/*', serve) }
  }
  async otpForm() {
    return this.page.evaluate(() => {
      const fields = [...document.querySelectorAll('input[autocomplete="one-time-code"]')]
        .filter(field => ['text', 'tel', 'password', 'number'].includes(field.type) &&
          field.getClientRects().length && !field.matches(':disabled') && !field.readOnly)
      if (fields.length !== 1) return null
      const field = fields[0], form = field.form
      if (!field.name || field.value || !form || form.method !== 'post' ||
          form.enctype !== 'application/x-www-form-urlencoded') return null
      const controls = [...form.elements].filter(control => control.name && !control.matches(':disabled'))
      if (controls.length > 24 || controls.some(control => control !== field &&
          (control.type !== 'hidden' || control.name === field.name))) return null
      return { name: field.name, target: form.action, hidden: controls.filter(control => control !== field)
        .map(control => [control.name, control.value]) }
    })
  }
  async prepareOtp(origin) {
    const target = publicTarget(this.page.url(), this.blocked)
    if (target.origin !== origin || target.hash) return false
    const form = await this.otpForm()
    if (!form || Buffer.byteLength(JSON.stringify(form)) > 16_384) return false
    const destination = publicTarget(form.target, this.blocked)
    if (destination.origin !== origin || destination.hash) return false
    const { privateKey, publicKey } = generateKeyPairSync('x25519')
    const request = { id: randomUUID(), origin, source: target.href, fieldRef: randomUUID(), revision: this.revision + 1,
      expiresAt: Date.now() + otpTtl, digest: jpegHash(JSON.stringify(form)), privateKey,
      publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url') }
    this.credentialRequest = request
    this.otpExpiry = setTimeout(() => {
      if (this.credentialRequest === request) void this.close({ save: false }).catch(() => {})
    }, otpTtl).unref()
    this.scheduleExpiry()
    return true
  }
  async fillCredential(action, request) {
    if (action.field !== 'otp' || action.origin !== request.origin || action.fieldRef !== request.fieldRef ||
        action.revision !== request.revision || Date.now() >= request.expiresAt ||
        this.page.url() !== request.source) throw new Rejected(409, 'El reto ya no está vigente.')
    const form = await this.otpForm()
    if (!form || jpegHash(JSON.stringify(form)) !== request.digest || this.revision !== request.revision ||
        this.page.url() !== request.source || Date.now() >= request.expiresAt)
      throw new Rejected(409, 'El reto ya no está vigente.')
    const target = publicTarget(form.target, this.blocked)
    if (target.origin !== request.origin || target.hash) throw new Rejected(409, 'El reto ya no está vigente.')
    const { otp } = this.decryptCredential(action.box, request, otpContext(this.user, this.id, request))
    if (typeof otp !== 'string' || !/^[a-z0-9]{4,32}$/i.test(otp)) throw new Rejected(422, 'Código no válido.')
    this.rememberCredential(otp)
    delete this.credentialRequest
    clearTimeout(this.otpExpiry)
    let body, keepSession = false
    try {
      const filled = await this.page.evaluate(({ name, otp }) => {
        const field = [...document.querySelectorAll('input[autocomplete="one-time-code"]')]
          .find(field => field.name === name && field.getClientRects().length)
        if (!field?.form) return false
        field.value = otp
        try { return field.value === otp }
        finally { field.value = '' }
      }, { name: form.name, otp })
      if (!filled || this.revision !== request.revision || this.page.url() !== request.source)
        throw new Rejected(409, 'El reto ya no está vigente.')
      body = Buffer.from(new URLSearchParams([...form.hidden, [form.name, otp]]).toString())
      const cookies = await this.context.cookies(target.href)
      const result = await this.fetcher(target, { method: 'POST', headers: {
        'content-type': 'application/x-www-form-urlencoded', origin: request.origin,
        cookie: cookies.map(cookie => cookie.name + '=' + cookie.value).join('; '),
      }, body, budget: this.budget })
      if (result.status < 200 || result.status >= 400) throw new Error('El sitio no aceptó el envío.')
      const setCookie = result.headers['set-cookie']?.split('\n').filter(header => !header.includes(otp) &&
        !header.replace(/%([0-9a-f]{2})/gi, (_, byte) => String.fromCharCode(parseInt(byte, 16))).includes(otp)).join('\n')
      if (setCookie) await this.showCredentialPage(target, { body: '', headers: { 'set-cookie': setCookie } })
      const challenge = this.page
      this.page = await this.context.newPage()
      await challenge.close()
      delete this.frame
      this.refs.clear()
      this.phase = 'agent'
      this.protectedPage = false
      keepSession = true
      this.summary = 'He enviado el código al sitio autorizado. No he comprobado que el acceso se completara.'
    } catch { this.summary = 'No he podido confirmar el envío del código.' }
    finally { body?.fill(0); if (!keepSession) await this.close({ save: false }) }
  }
  async verifyLogin(navigation, request, deadline, check) {
    const { page } = navigation
    let previous, since = 0
    while (!this.closing && (!check || this.loginCheck === check) && !navigation.blocked && Date.now() < deadline) {
      if (navigation.status >= 400) return
      if (navigation.status !== undefined) {
        const candidate = await page.evaluate(({ address, destination, resultDocument }) => {
          const url = new URL(location.href)
          const source = new URL(address), target = new URL(destination)
          const response = resultDocument && new URL(resultDocument)
          if (url.origin !== source.origin && url.origin !== target.origin) return { waiting: 'origin' }
          if (response && (url.origin !== response.origin || url.pathname !== response.pathname || url.search !== response.search))
            return { waiting: 'document_mismatch' }
          if (document.readyState !== 'complete') return { waiting: 'document_loading' }
          if (document.querySelector('form input[name="SAMLResponse"]')) return { waiting: 'saml_pending' }
          const loginPage = [source, target].some(address => url.origin === address.origin && url.pathname === address.pathname)
          return { url: url.href, document: performance.timeOrigin, loginPage }
        }, { address: request.source, destination: navigation.target,
          resultDocument: navigation.released ? undefined : navigation.resultDocument }).catch(() => undefined)
        if (candidate?.url) {
          const fields = await Promise.all(page.frames().map(async frame => {
            if (!await frame.locator('input[type=password]').evaluateAll(inputs => inputs.some(input =>
              input.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
              input.getBoundingClientRect().width > 0 && input.getBoundingClientRect().height > 0))) return false
            for (let current = frame; current.parentFrame(); current = current.parentFrame()) {
              const element = await current.frameElement()
              try { if (!await element.evaluate(visibleField)) return false }
              finally { await element.dispose() }
            }
            return true
          })).catch(() => undefined)
          if (fields && page.url() === candidate.url && page === this.page) {
            const form = fields.some(Boolean)
            navigation.evidence = { passwordField: form, loginPage: candidate.loginPage }
            const key = JSON.stringify([candidate.url, candidate.document, candidate.loginPage, form])
            const conclusive = check ? !form && !candidate.loginPage : !candidate.loginPage || !form
            if (conclusive &&
                key === previous && Date.now() - since >= 600)
              return { loginPage: candidate.loginPage, form }
            if (key !== previous) { previous = key; since = Date.now() }
            navigation.waiting = candidate.loginPage ? 'login_page' : form ? 'visible_password' : 'settling'
          } else { previous = undefined; delete navigation.evidence; navigation.waiting = 'frame_changed' }
        } else { previous = undefined; delete navigation.evidence; navigation.waiting = candidate?.waiting ?? 'probe_failed' }
      }
      await delay(200)
    }
  }
  async finishLoginCheck(navigation, request, check, log) {
    const result = await this.verifyLogin(navigation, request, Date.now() + 45_000, check).catch(() => undefined)
    if (this.loginCheck !== check || this.closing) return
    const otp = result && await this.otpForm().catch(() => true)
    if (this.loginCheck !== check || this.closing) return
    delete this.loginCheck
    const verified = result && !result.form && !result.loginPage && !otp
    const summary = verified ? 'El sitio respondió y ya no muestra el formulario de inicio de sesión.'
      : 'No he podido verificar el resultado del inicio de sesión.'
    this.summary = summary
    this.credentialResult = { id: request.id, summary }
    if (verified) {
      this.phase = 'agent'
      delete this.reason
    } else this.reason = 'No se pudo comprobar el acceso. Revisa el resultado en el navegador.'
    this.revision++
    log('verify_late', verified ? 'form_gone' : 'unverified', { ...navigation.evidence,
      ...(!verified ? { waiting: navigation.waiting } : {}) })
    await this.capture(true).catch(() => {})
  }
  async submitCredential(action, request) {
    const { form, target, source } = await this.credentialForm(request.ref)
    if (source.href !== request.source || request.origin !== action.origin ||
        request.recipientOrigin !== action.recipientOrigin || target.origin !== (request.recipientOrigin ?? request.origin) ||
        jpegHash(JSON.stringify(form)) !== request.digest)
      throw new Rejected(422, 'El formulario cambió. Omite la solicitud y vuelve a intentarlo.')
    const { username, password } = this.decryptCredential(action.box, request,
      request.recipientOrigin ? [request.id, request.origin, request.recipientOrigin] : undefined)
    if (typeof password !== 'string' || !password || password.length > 512 ||
        form.username && (typeof username !== 'string' || !username || username.length > 512))
      throw new Rejected(422, 'Revisa los datos de inicio de sesión.')
    if (form.username) this.rememberCredential(username)
    this.rememberCredential(password)
    delete this.credentialResult
    const page = this.page
    const fields = page.locator('form').nth(form.formIndex)
    const field = (name, selector) => fields.locator(selector + '[name=' + JSON.stringify(name) + ']')
    const navigation = { page, origin: source.origin, loginPage: safeUrl(source.href), recipientOrigin: request.recipientOrigin,
      target: target.href, submitting: false, sent: false }
    this.credentialNavigation = navigation
    const log = (stage, outcome, details) => console.info(JSON.stringify({ event: 'browser.credential_submit', stage,
      ...(outcome ? { outcome } : {}), ...details }))
    let cdp
    let stage = 'fill', failed = false, deferred = false
    try {
      cdp = await this.context.newCDPSession(page)
      cdp.on('Page.frameNavigated', ({ frame }) => {
        if (frame.parentId || !navigation.finalDocument || frame.url.split('#')[0] !== navigation.finalDocument ||
            this.credentialNavigation !== navigation) return
        delete this.credentialNavigation
        navigation.released = true
        log('credential_scope', 'released_on_commit')
      })
      await cdp.send('Page.enable')
      if (form.username) await field(form.username, 'input').fill(username)
      if (page.url() !== source.href) throw new Error()
      await field(form.password, 'input[type=password]').fill(password)
      log('filled')
      stage = 'form_changed'
      const current = await this.credentialForm(request.ref)
      if (current.source.href !== source.href || jpegHash(JSON.stringify(current.form)) !== request.digest) throw new Error()
      this.navigationHops = 0
      navigation.submitting = true
      stage = 'click'
      await fields.locator(':is(button,input):is([type=submit],button:not([type]))').filter({ visible: true }).click()
      log('click_dispatched')
      for (let wait = 0; navigation.status === undefined && !navigation.blocked && wait < 50; wait++) await delay(100)
      stage = navigation.blocked ? 'navigation_blocked' : !navigation.sent ? 'no_post' :
        navigation.status === undefined ? 'no_response' : 'http_error'
      if (!navigation.sent || navigation.blocked || !(navigation.status < 400)) throw new Error()
      stage = 'verify'
      const result = await this.verifyLogin(navigation, request, Date.now() + 8000)
      if (!result) {
        if (!navigation.released || navigation.blocked || navigation.status >= 400) throw new Error()
        deferred = true
        this.summary = 'El sitio recibió el envío. Sigo comprobando el acceso.'
        log('verify', 'pending', { ...navigation.evidence, waiting: navigation.waiting })
        return
      }
      const evidence = { passwordField: result.form, loginPage: result.loginPage }
      if (await this.prepareOtp(safeUrl(page.url(), true) === target.origin ? target.origin : source.origin)) {
        log('verify', 'otp', evidence)
        return
      }
      if (result.form && navigation.released) {
        deferred = true
        this.summary = 'El sitio recibió el envío. Sigo comprobando el acceso.'
        log('verify', 'pending', evidence)
        return
      }
      if (!result.form && !result.loginPage) {
        this.summary = 'El sitio respondió y ya no muestra el formulario de inicio de sesión.'
        log('verify', 'form_gone', evidence)
      } else {
        failed = true
        this.summary = 'El sitio sigue mostrando el formulario, indicó un error o no completó la navegación.'
        log('verify', result.form ? 'form_present' : 'login_page', evidence)
      }
    } catch {
      failed = true
      log(stage, 'unverified', stage === 'verify' ? { ...navigation.evidence, waiting: navigation.waiting } : undefined)
      this.summary = 'No he podido verificar el resultado del inicio de sesión.'
    } finally {
      if (this.credentialNavigation === navigation) delete this.credentialNavigation
      await cdp?.detach().catch(() => {})
      if (page.url() === source.href) await field(form.password, 'input[type=password]').fill('').catch(() => {})
      if (this.credentialRequest === request) {
        this.phase = failed || deferred ? 'manual' : 'agent'
        if (failed) this.reason = 'No se pudo comprobar el acceso. Revisa el resultado en el navegador.'
        else delete this.reason
        if (deferred) {
          const check = {}
          this.credentialResult = { id: request.id, summary: this.summary }
          this.loginCheck = check
          void this.finishLoginCheck(navigation, request, check, log)
        }
      }
    }
  }
  async action(actor, action) {
    if (this.closing || this.busy || action.revision !== this.revision) {
      throw new Rejected(409, 'La sesión de navegador cambió.')
    }
    this.touch()
    this.busy = true
    try {
      if (this.loginCheck && actor === 'user' &&
          ['input', 'navigate', 'resume', 'close', 'recover_credential'].includes(action.kind)) {
        delete this.loginCheck
        this.summary = 'Comprueba el acceso en el navegador.'
        this.credentialResult = { ...this.credentialResult, summary: this.summary }
        this.revision++
      }
      if (actor === 'user' && action.kind === 'revoke_approval') {
        delete this.approvedOrigin
        if (!this.pending && !this.credentialRequest) this.revision++
        return this.view()
      }
      if (this.credentialRequest) {
        const request = this.credentialRequest
        if (actor !== 'user' || action.id !== request.id ||
            ![request.fieldRef ? 'fillCredential' : 'submit_credential', 'skip_credential'].includes(action.kind))
          throw new Rejected(409, 'El navegador está esperando una credencial.')
        if (action.kind === 'submit_credential') await this.submitCredential(action, request)
        else if (action.kind === 'fillCredential') await this.fillCredential(action, request)
        else if (request.fieldRef) await this.close({ save: false })
        else this.phase = action.manual ? 'manual' : 'agent'
        if (this.credentialRequest === request) delete this.credentialRequest
      }
      else if (action.kind === 'recover_credential' && actor === 'user') await this.recoverCredential(action)
      else if (action.kind === 'close' && actor === 'user') await this.close()
      else if (action.kind === 'decision' && actor === 'user') {
        const pending = this.pending
        if (pending?.id !== action.id) throw new Rejected(409, 'La aprobación ya no está pendiente.')
        if (action.choice === 'approve_all') {
          if (!pending.scope || pending.scope !== safeUrl(this.page?.url(), true))
            throw new Rejected(409, 'El origen de la sesión cambió.')
          this.approvedOrigin = pending.scope
        }
        delete this.pending
        pending.resolve(action.choice !== 'reject')
        try { await pending.operation }
        catch (error) {
          this.revision++
          reportBrowserFailure('apply_approval', error)
          throw error
        }
      } else if (this.pending) {
        if (actor === 'user' && action.kind === 'take' && this.phase === 'agent') this.phase = 'manual'
        else if (actor === 'user' && this.phase === 'manual' && action.kind === 'resume') await this.resume()
        else if (actor === 'user' && this.phase === 'manual' && action.kind === 'input') await this.execute(actor, action)
        else throw new Rejected(409, 'El navegador está esperando aprobación.')
        if (action.kind === 'input') void this.capture(true).catch(() => {})
        else await this.capture(true).catch(() => {})
        return this.view()
      }
      else if (action.kind === 'take' && actor === 'user' && this.phase === 'agent') this.phase = 'manual'
      else if (action.kind === 'resume' && actor === 'user' && this.phase === 'manual') await this.resume()
      else {
        if (this.phase !== (actor === 'agent' ? 'agent' : 'manual')) throw new Rejected(409, 'El navegador no está bajo tu control.')
        await this.run(() => this.execute(actor, action))
      }
      this.revision++
      this.scheduleExpiry()
      if (this.phase !== 'finished' && !(actor === 'user' && action.kind === 'navigate')) {
        const capture = this.capture(['submit_credential', 'decision', 'input'].includes(action.kind)).catch(() => {})
        if (action.kind !== 'input') await capture
      }
      return this.view(actor === 'agent')
    } finally { this.busy = false }
  }
  async resume() {
    await this.saveProfile().catch(error => {
      if (error.status !== 412) throw error
    })
    this.phase = 'agent'
    delete this.reason
    delete this.manualRedirect
    delete this.addressNavigation
    delete this.navigationError
  }
  async execute(actor, action) {
    switch (action.kind) {
      case 'navigate': {
        if (actor !== 'user') return this.goto(action.url)
        const target = publicTarget(action.url, this.blocked)
        const page = this.page
        this.navigationHops = 0
        delete this.manualRedirect
        delete this.navigationError
        this.logManualNavigation('address_dispatched', target.href)
        const navigation = page.goto(target.href, { waitUntil: 'commit', timeout: 12_000 })
        this.addressNavigation = navigation
        void navigation.catch(error => {
          if (this.closing || this.phase !== 'manual' || this.page !== page || this.addressNavigation !== navigation) return
          reportBrowserFailure('manual_address', error)
          this.navigationError = 'No se pudo abrir la dirección. Comprueba la página antes de repetirlo.'
          this.revision++
        }).finally(() => {
          if (this.addressNavigation === navigation) delete this.addressNavigation
        })
        return
      }
      case 'snapshot': case 'download': return
      case 'scroll': return this.page.mouse.wheel(0, action.delta)
      case 'press': return this.press(action.key, actor)
      case 'wait': {
        if (action.text) await this.page.getByText(action.text, { exact: true }).first().waitFor()
        else await delay(action.ms)
        return
      }
      case 'tabs': {
        if (action.operation === 'list') return
        if (action.operation === 'new') { this.page = await this.context.newPage(); return action.url ? this.goto(action.url) : undefined }
        const page = this.tabs.get(action.tab)
        if (!page) throw new Rejected(404, 'Pestaña inexistente.')
        if (action.operation === 'close') { if (this.tabs.size > 1) await page.close(); return }
        this.page = page
        return
      }
      case 'click': return this.element(action.ref, async (cdp, node) => this.click(...await this.coordinates(cdp, node)))
      case 'type': return this.element(action.ref, async (cdp, node) => {
        const { node: { nodeName, attributes = [] } } = await cdp.send('DOM.describeNode', node)
        const attrs = Object.fromEntries(Array.from({ length: attributes.length / 2 }, (_, i) => attributes.slice(i * 2, i * 2 + 2)))
        if (!['INPUT', 'TEXTAREA'].includes(nodeName) || /password|hidden|file/i.test(attrs.type ?? '') ||
            /pass|pwd|otp|secret|token|cvc|cvv/i.test((attrs.name ?? '') + ' ' + (attrs.autocomplete ?? ''))) {
          throw new Rejected(400, 'La entrada sensible requiere control manual.')
        }
        await cdp.send('DOM.focus', node)
        await this.page.keyboard.press('ControlOrMeta+a')
        await this.page.keyboard.insertText(action.text)
      })
      case 'select': return this.element(action.ref, async (cdp, node) => {
        const { object } = await cdp.send('DOM.resolveNode', node)
        const { result } = await cdp.send('Runtime.callFunctionOn', { objectId: object.objectId, arguments: [{ value: action.value }],
          returnByValue: true, functionDeclaration: `function(value) {
            if (this.tagName !== 'SELECT' || !Array.from(this.options).some(option => option.value === value && !option.disabled)) return false
            this.value = value
            this.dispatchEvent(new Event('input', { bubbles: true }))
            this.dispatchEvent(new Event('change', { bubbles: true }))
            return true
          }` })
        if (!result.value) throw new Rejected(400, 'Opción no disponible.')
      })
      case 'upload': return this.element(action.ref, async (cdp, node) => {
        const root = await realpath(this.work)
        const file = await realpath(resolve(root, action.path)).catch(() => '')
        if (!file.startsWith(root + sep) || !(await stat(file)).isFile() || (await stat(file)).size > 24 * 1024 * 1024) {
          throw new Rejected(400, 'Archivo de trabajo no disponible.')
        }
        if (await this.ask({ label: 'Adjuntar ' + basename(file), target: safeUrl(this.page.url()), fields: [] })) {
          await cdp.send('DOM.setFileInputFiles', { ...node, files: [file] })
        }
      })
      case 'input':
        if (actor !== 'user') break
        if (this.navigationError) {
          delete this.navigationError
          this.revision++
        }
        if (action.event === 'click') {
          delete this.addressNavigation
          const { x, y } = action, page = this.page, address = page.url()
          const hit = await Promise.race([page.evaluate(({ x, y }) => {
            const element = document.elementFromPoint(x, y)
            if (!element) return 'none'
            if (element.closest('a[href]')) return 'link'
            if (element.closest('button,input[type=submit],[role=button]')) return 'button'
            if (element.matches('iframe,frame')) return 'frame'
            return 'other'
          }, { x, y }).catch(() => 'unknown'), delay(250, 'unknown', { ref: false })])
          this.navigationHops = 0
          delete this.manualRedirect
          this.logManualNavigation('click', address, undefined, { x, y, hit })
          await page.mouse.click(x, y)
          this.logManualNavigation('click_dispatched', address)
          return
        }
        if (action.event === 'key') {
          if (['Enter', 'Space'].includes(action.key)) {
            this.navigationHops = 0
            delete this.manualRedirect
          }
          return this.press(action.key, actor)
        }
        if (action.event === 'text') return this.page.keyboard.insertText(action.text)
        break
      case 'request_user':
        if (actor !== 'agent') break
        this.reason = this.externalText(action.reason, 250)
        this.phase = 'manual'
        return
      case 'request_credential':
        if (actor !== 'agent') break
        return this.requestCredential(action.ref)
      case 'close':
        this.summary = this.externalText(action.summary, 1200)
        return this.close()
    }
    throw new Rejected(400, 'Acción no disponible.')
  }
  async saveProfile() {
    try {
      if (this.context && this.artifacts) {
        const state = await this.context.storageState({ indexedDB: !this.credentialValues })
        if (this.credentialValues) {
          state.origins = []
          state.cookies = state.cookies.filter(cookie => Object.values(cookie).every(value => {
            if (typeof value !== 'string') return true
            const decoded = value.replace(/%([0-9a-f]{2})/gi, (_, byte) => String.fromCharCode(parseInt(byte, 16)))
            return this.redact(value) === value && this.redact(decoded) === decoded
          }))
        }
        await this.artifacts.save(this.user, state)
      }
    } catch (error) {
      reportBrowserFailure('persist_profile', error)
      throw error
    }
  }
  async close({ save = true } = {}) {
    if (this.closing) return
    this.closing = true
    clearInterval(this.timer)
    clearTimeout(this.expiry)
    clearTimeout(this.otpExpiry)
    this.pending?.resolve(false)
    delete this.pending
    delete this.credentialRequest
    delete this.approvedOrigin
    try { if (save) await this.saveProfile() }
    finally {
      this.phase = 'finished'
      this.revision++
      try {
        try { await this.browser?.close(); if (this.home) await rm(this.home, { recursive: true, force: true }) }
        finally { this.onClose() }
      } catch (error) {
        reportBrowserFailure('close', error)
        throw error
      }
    }
  }
}
