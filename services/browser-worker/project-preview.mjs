import { createHash } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { chromium } from 'playwright'

const url = 'https://project.nexo.invalid/'
const name = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 180
const roles = ['heading', 'button', 'link', 'form', 'region', 'textbox', 'combobox']
const bounded = (value, size) => String(value).replace(/[\x00-\x1f\x7f]+/g, ' ').slice(0, size)

export function previewInput(input) {
  const { html, checks } = input ?? {}
  const bundle = typeof html === 'string' && Buffer.byteLength(html) <= 350_000 &&
    /^<!doctype html>[\s\S]*?<script>([\s\S]+)<\/script><\/body><\/html>$/.exec(html)
  if (!bundle || (html.match(/<\/script\b/gi) ?? []).length !== 1 ||
    !Array.isArray(checks) || checks.length < 1 || checks.length > 6 ||
    !checks.some(check => ['text', 'role'].includes(check?.kind)) ||
    checks.some(check => !name(check?.name) || (check.kind === 'role'
      ? !roles.includes(check.role) || Object.keys(check).length !== 3
      : !['button', 'text'].includes(check.kind) || Object.keys(check).length !== 2))) {
    throw Error('Vista o comprobaciones de proyecto no válidas.')
  }
  const sha = createHash('sha256').update(bundle[1]).digest('base64')
  return {
    html, checks,
    csp: "sandbox allow-scripts; default-src 'none'; script-src 'sha256-" + sha +
      "'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
  }
}

export async function runChecks(page, checks, consoleEntries, capture) {
  const results = []
  for (const check of checks) {
    const locator = check.kind === 'button'
      ? page.getByRole('button', { name: check.name, exact: true }).and(page.locator('button[type="button"]:not(form *)'))
      : check.kind === 'role' ? page.getByRole(check.role, { name: check.name, exact: true })
        : page.getByText(check.name, { exact: true })
    const consoleStart = results.length ? consoleEntries.length : 0
    let ok = false
    let observed = 'La página abandonó la vista aislada.'
    if (page.url() === url) {
      try {
        if (check.kind === 'button') await locator.click({ timeout: 1500 })
        else await locator.filter({ visible: true }).first().waitFor({ state: 'visible', timeout: 1500 })
        ok = true
        observed = check.kind === 'button' ? 'Se pulsó el botón seguro.' : 'Se encontró el elemento visible.'
      } catch {
        const count = await locator.count().catch(() => 0)
        observed = count === 0 ? 'Sin coincidencias.' : count + ' coincidencia(s); no se pudo ' + (check.kind === 'button' ? 'pulsar el botón.' : 'ver el elemento.')
      }
    }
    const dom = await page.evaluate(() => {
      const nodes = document.querySelectorAll('h1,h2,h3,button,label,legend,[role],a[href]')
      const visible = [...nodes].filter(node => node.getClientRects().length).slice(0, 18)
      const excerpt = visible.map(node => {
        const text = node.getAttribute('aria-label') || node.innerText || ''
        const role = node.getAttribute('role') || node.tagName.toLowerCase()
        return role.slice(0, 24) + ': ' + text.trim().slice(0, 72)
      })
      return excerpt.join(' | ') || (document.body?.innerText ?? '').slice(0, 800)
    }).catch(() => '')
    results.push({ action: check.kind === 'button' ? 'click' : 'visible', expected: check, ok, observed,
      dom: bounded(dom, 950), console: consoleEntries.slice(consoleStart, consoleStart + 4),
      jpeg: await capture().catch(() => null) })
  }
  return results
}

export async function inspectProject(input, deployment = 'local') {
  const { html, checks, csp } = previewInput(input)
  if (deployment !== 'restricted-pod' && Object.values(networkInterfaces()).flat().some(address => !address.internal)) {
    throw Error('El operador de proyecto requiere un entorno sin red.')
  }
  const browser = await chromium.launch({ chromiumSandbox: true, timeout: 10_000,
    args: ['--disable-quic', '--disable-background-networking'], env: { PATH: process.env.PATH } })
  try {
    const context = await browser.newContext({ javaScriptEnabled: true, acceptDownloads: false,
      offline: true, viewport: { width: 960, height: 640 } })
    let served = false, denied = 0, errors = 0
    await context.routeWebSocket('**/*', socket => { denied++; socket.close() })
    await context.route('**/*', async route => {
      const req = route.request()
      if (served || req.method() !== 'GET' || req.url() !== url || !req.isNavigationRequest()) {
        denied++
        return route.abort()
      }
      served = true
      await route.fulfill({ body: html, contentType: 'text/html; charset=utf-8',
        headers: { 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' } })
    })
    const page = await context.newPage()
    const consoleEntries = []
    const log = (level, message) => { if (consoleEntries.length < 24) consoleEntries.push(bounded(level + ': ' + message, 180)) }
    page.on('pageerror', error => { errors++; log('error', error.message) })
    page.on('console', entry => {
      if (entry.location().url !== url) return
      if (entry.type() === 'error') errors++
      log(entry.type(), entry.text())
    })
    const loaded = await page.goto(url, { waitUntil: 'load', timeout: 7000 })
    if (!loaded?.ok()) throw Error('No arrancó la vista del proyecto.')
    const capture = (quality, timeout, clip) => page.screenshot({ type: 'jpeg', quality, timeout, ...(clip ? { clip } : {}),
      mask: [page.locator('input, textarea, select, [contenteditable]')], maskColor: '#e5e7eb' })
    const results = await runChecks(page, checks, consoleEntries, async () => {
      const jpeg = (await capture(25, 1300, { x: 0, y: 0, width: 640, height: 400 })).toString('base64')
      return jpeg.length <= 55_000 ? jpeg : null
    })
    const passed = results.filter(result => result.ok).length
    if (page.url() !== url || passed !== checks.length || errors || denied) return { ok: false, passed, errors, denied, results }
    const jpeg = (await capture(60, 3000)).toString('base64')
    return { ok: !errors && !denied && page.url() === url, passed, errors, denied, results, jpeg }
  } finally { await browser.close() }
}
