import { createHash } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { chromium } from 'playwright'

const url = 'https://project.nexo.invalid/'
const name = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 180
const desktopViewport = { width: 960, height: 640 }
const mobileViewport = { width: 320, height: 640 }

export async function projectMobileOverflow(page) {
  const previous = page.viewportSize()
  await page.setViewportSize(mobileViewport)
  try {
    return await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth))
  } finally {
    await page.setViewportSize(previous ?? desktopViewport)
  }
}

export async function checkProjectActions(page, checks) {
  const visibleText = text => page.getByText(text, { exact: true }).filter({ visible: true })
  const alreadyVisible = new Set()
  for (const check of checks) {
    if (check.kind === 'new-text' && await visibleText(check.name).count()) alreadyVisible.add(check.name)
  }
  let passed = 0
  for (const check of checks) {
    try {
      if (check.kind === 'button') {
        await page.getByRole('button', { name: check.name, exact: true })
          .and(page.locator('button[type="button"]:not(form *)')).click()
      } else {
        if (check.kind === 'new-text' && alreadyVisible.has(check.name)) break
        await visibleText(check.name).waitFor({ state: 'visible' })
      }
      passed++
    } catch { break }
  }
  return passed
}

export function previewInput(input) {
  const { html, checks } = input ?? {}
  const bundle = typeof html === 'string' && Buffer.byteLength(html) <= 350_000 &&
    /^<!doctype html>[\s\S]*?<script>([\s\S]+)<\/script><\/body><\/html>$/.exec(html)
  if (!bundle || (html.match(/<\/script\b/gi) ?? []).length !== 1 ||
    !Array.isArray(checks) || checks.length < 1 || checks.length > 6 ||
    !checks.some(check => check?.kind === 'text') ||
    checks.some(check => !['button', 'text', 'new-text'].includes(check?.kind) || !name(check.name) || Object.keys(check).length !== 2)) {
    throw Error('Vista o comprobaciones de proyecto no válidas.')
  }
  const sha = createHash('sha256').update(bundle[1]).digest('base64')
  return {
    html, checks,
    csp: "sandbox allow-scripts; default-src 'none'; script-src 'sha256-" + sha +
      "'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
  }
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
      offline: true, viewport: desktopViewport })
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
    page.setDefaultTimeout(2500)
    page.on('pageerror', () => { errors++ })
    page.on('console', entry => { if (entry.type() === 'error' && entry.location().url === url) errors++ })
    const loaded = await page.goto(url, { waitUntil: 'load', timeout: 7000 })
    if (!loaded?.ok()) throw Error('No arrancó la vista del proyecto.')
    const initialOverflow = await projectMobileOverflow(page)
    const passed = await checkProjectActions(page, checks)
    if (page.url() !== url || passed !== checks.length || errors || denied) return { ok: false, passed, errors, denied }
    const mobileOverflow = Math.max(initialOverflow, await projectMobileOverflow(page))
    if (mobileOverflow) return { ok: false, passed, errors, denied, mobileOverflow }
    const jpeg = await page.screenshot({ type: 'jpeg', quality: 60, timeout: 5000,
      mask: [page.locator('input, textarea, select, [contenteditable]')], maskColor: '#e5e7eb' })
    return { ok: !errors && !denied && page.url() === url, passed, errors, denied, jpeg: jpeg.toString('base64') }
  } finally { await browser.close() }
}
