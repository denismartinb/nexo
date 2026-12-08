import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import axe from 'axe-core'
import lighthouse from 'lighthouse'
import { chromium } from 'playwright-core'
import { brandScan, darkModeProblems, pageDesign } from './design.mjs'
import { parseFlow, runFlow } from './flow.mjs'

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.csv': 'text/csv', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.avif': 'image/avif',
}
const csp = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts"
// P21 (`--app`): la política del sitio publicado en su propio origen, que deja guardar datos en el navegador.
const appCsp = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
const appMode = process.argv.includes('--app')
// P23 (`--design`): rúbrica de diseño (44 px, tipografía del sistema, modo oscuro, marcas) aparte de `problems`.
const designMode = process.argv.includes('--design')
const flags = [
  '--disable-background-networking', '--disable-component-update', '--disable-domain-reliability', '--disable-sync',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
]
const networkFlags = origin => [...flags, '--proxy-server=http://127.0.0.1:9',
  '--proxy-bypass-list=<-loopback>;' + new URL(origin).host]
const screenshots = { desktop: '.nexo-audit/desktop.png', mobile: '.nexo-audit/mobile.png' }
const darkScreenshots = { desktopDark: '.nexo-audit/desktop-dark.png', mobileDark: '.nexo-audit/mobile-dark.png' }

function siteServer(root, policy = () => csp) {
  return createServer(async (request, response) => {
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') return response.writeHead(405).end()
      const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname)
      let file = resolve(root, '.' + pathname)
      if (file !== root && !file.startsWith(root + sep)) return response.writeHead(404).end()
      if ((await stat(file)).isDirectory()) file = join(file, 'index.html')
      const body = await readFile(file)
      response.writeHead(200, {
        'Content-Type': types[extname(file)] ?? 'application/octet-stream',
        'Content-Security-Policy': policy(), 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff',
      })
      response.end(request.method === 'HEAD' ? undefined : body)
    } catch { response.writeHead(404).end() }
  })
}

async function inspect(browser, origin, problems, viewport, screenshot, onRoot) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' })
  // Opaque sandbox origins may request same-site assets, but cannot reach any other origin.
  await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort())
  try {
    const page = await context.newPage()
    page.on('pageerror', error => problems.add('JavaScript: ' + error.message))
    page.on('console', msg => { if (msg.type() === 'error') problems.add('Consola: ' + msg.text()) })
    page.on('requestfailed', request => problems.add('Petición fallida: ' + request.url()))
    page.on('response', response => { if (response.status() >= 400) problems.add('HTTP ' + response.status() + ': ' + response.url()) })
    const pages = new Set([origin + '/'])
    for (const url of pages) {
      if (pages.size > 40) { problems.add('La inspección supera 40 páginas internas.'); break }
      const response = await page.goto(url, { waitUntil: 'load', timeout: 15_000 })
      if (!response?.ok()) { problems.add('Enlace interno inválido: ' + url); continue }
      await page.evaluate(() => document.fonts.ready)
      const ids = new Set(await page.locator('[id], a[name]').evaluateAll(items => items.map(item => item.id || item.getAttribute('name'))))
      const links = await page.locator('a[href]').evaluateAll(items => items.map(item => item.href))
      for (const href of links) {
        let parsed
        try { parsed = new URL(href) } catch { continue }
        if (parsed.origin !== origin) continue
        if (parsed.href.startsWith(url + '#')) {
          let key
          try { key = decodeURIComponent(parsed.hash.slice(1)) } catch { problems.add('Ancla inválida: ' + href); continue }
          if (key && !key.startsWith('/') && !ids.has(key) && key.toLowerCase() !== 'top') problems.add('Ancla inválida: ' + href)
        } else {
          parsed.hash = ''
          pages.add(parsed.href)
        }
      }
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) {
        problems.add('Desborde horizontal (' + viewport.width + ' px): ' + url)
      }
      for (const issue of await page.evaluate(async source => {
        (0, eval)(source)
        const audit = await globalThis.axe.run()
        return audit.violations.filter(issue => ['serious', 'critical'].includes(issue.impact)).map(issue => issue.id)
      }, axe.source)) problems.add('axe (' + viewport.width + ' px): ' + issue + ' en ' + url)
      if (url === origin + '/') {
        await page.screenshot({ path: screenshot, fullPage: true, animations: 'disabled', timeout: 15_000 })
        await onRoot?.(page)
      }
    }
  } finally {
    await context.close()
  }
}

/** P23: la portada con el sistema en oscuro: captura, apariencia y contraste (axe, solo color-contrast). */
async function dark(browser, origin, viewport, screenshot) {
  const context = await browser.newContext({ viewport, colorScheme: 'dark', serviceWorkers: 'block' })
  await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort())
  try {
    const page = await context.newPage()
    await page.goto(origin + '/', { waitUntil: 'load', timeout: 15_000 })
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: screenshot, fullPage: true, animations: 'disabled', timeout: 15_000 })
    const { appearance } = await pageDesign(page, { mobile: false })
    const contrast = await page.evaluate(async source => {
      (0, eval)(source)
      const audit = await globalThis.axe.run({ runOnly: ['color-contrast'] })
      return audit.violations.reduce((n, issue) => n + issue.nodes.length, 0)
    }, axe.source)
    return { appearance, problems: contrast ? [`Diseño · contraste en oscuro (${viewport.width} px): ${contrast} textos por debajo de AA.`] : [] }
  } finally { await context.close() }
}

async function scores(url, executablePath) {
  const profile = await mkdtemp(join(tmpdir(), 'nexo-lighthouse-'))
  const chrome = spawn(executablePath, [
    ...networkFlags(url), '--headless=new', '--no-first-run', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'about:blank',
  ], { stdio: 'ignore' })
  let spawnError
  chrome.on('error', error => { spawnError = error })
  try {
    let port
    for (let attempt = 0; attempt < 100 && !port; attempt++) {
      if (spawnError || chrome.exitCode != null) throw spawnError || new Error('Chromium terminó antes de Lighthouse.')
      port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then(value => Number(value.split('\n')[0]), () => undefined)
      if (!port) await delay(100)
    }
    if (!port) throw new Error('Lighthouse no pudo conectar a Chromium.')
    const audit = await lighthouse(url, { port, onlyCategories: ['performance', 'accessibility'], logLevel: 'silent' })
    if (!audit || audit.lhr.runtimeError) throw new Error(audit?.lhr.runtimeError?.message ?? 'Lighthouse no devolvió puntuaciones.')
    const { performance, accessibility } = audit.lhr.categories
    return { performance: Math.round(performance.score * 100), accessibility: Math.round(accessibility.score * 100) }
  } finally {
    if (chrome.pid && chrome.exitCode == null && chrome.signalCode == null) {
      const closed = new Promise(resolve => chrome.once('close', resolve))
      chrome.kill('SIGKILL')
      await closed
    }
    await rm(profile, { recursive: true, force: true })
  }
}

const root = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? 'dist')
// En modo app, escritorio y recorrido van con la política publicada (con almacenamiento) y móvil con la de la
// vista previa (caja de arena, sin almacenamiento): la app debe funcionar en los dos.
let sandboxed = !appMode
const server = siteServer(root, () => sandboxed ? csp : appCsp)
const problems = new Set()
let design

/** P21: si el código usa el almacén de datos, exige y ejecuta el recorrido de uso. */
async function flowProblems(browser, origin) {
  let usesStore = false
  const scan = async dir => {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) await scan(path)
      else if (/\.(tsx?|jsx?)$/.test(entry.name) && !/\.test\./.test(entry.name) && !['store.ts', 'data.ts'].includes(entry.name) &&
        /\bcreate(?:Store|Data)\s*[<(]/.test(await readFile(path, 'utf8'))) usesStore = true
    }
  }
  await scan('src')
  const raw = await readFile('nexo-flow.json', 'utf8').catch(() => undefined)
  if (raw === undefined) return usesStore ? ['La app guarda datos pero falta nexo-flow.json con un recorrido de uso (crear, recargar, comprobar). Lee DATA.md.'] : []
  let parsed
  try { parsed = parseFlow(JSON.parse(raw)) } catch { return ['nexo-flow.json no es JSON válido.'] }
  if (parsed.problems) return parsed.problems
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort())
  try {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push('Recorrido de uso, JavaScript: ' + error.message))
    await page.goto(origin + '/', { waitUntil: 'load', timeout: 15_000 })
    return [...await runFlow(page, parsed.steps), ...errors]
  } finally { await context.close() }
}
try {
  await rm('.nexo-audit', { recursive: true, force: true })
  await mkdir('.nexo-audit')
  await new Promise((accept, reject) => server.once('error', reject).listen(0, '127.0.0.1', accept))
  const origin = 'http://127.0.0.1:' + server.address().port
  const executablePath = process.env.NEXO_CHROMIUM_BIN ??
    (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : chromium.executablePath())
  const browser = await chromium.launch({ executablePath, chromiumSandbox: true, args: networkFlags(origin) })
  try {
    const designProblems = new Set()
    let light
    const check = mobile => designMode && (async page => {
      const result = await pageDesign(page, { mobile })
      for (const problem of result.problems) designProblems.add(problem)
      if (mobile) light = result.appearance
    })
    await inspect(browser, origin, problems, { width: 1440, height: 900 }, screenshots.desktop, check(false) || undefined)
    if (appMode) for (const problem of await flowProblems(browser, origin)) problems.add(problem)
    sandboxed = true
    await inspect(browser, origin, problems, { width: 390, height: 844 }, screenshots.mobile, check(true) || undefined)
    if (designMode) {
      const desktopDark = await dark(browser, origin, { width: 1440, height: 900 }, darkScreenshots.desktopDark)
      const mobileDark = await dark(browser, origin, { width: 390, height: 844 }, darkScreenshots.mobileDark)
      if (light) for (const problem of darkModeProblems(light, mobileDark.appearance)) designProblems.add(problem)
      for (const problem of [...desktopDark.problems, ...mobileDark.problems, ...await brandScan('.')]) designProblems.add(problem)
      design = { problems: [...designProblems], screenshots: darkScreenshots }
    }
    sandboxed = !appMode
  } finally {
    await browser.close()
  }
  process.stdout.write(JSON.stringify({ ...await scores(origin + '/', executablePath), screenshots, problems: [...problems], ...(design ? { design } : {}) }) + '\n')
} finally {
  server.close()
}
