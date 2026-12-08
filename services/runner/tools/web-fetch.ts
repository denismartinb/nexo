import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { z } from 'zod'
import { normalizeUrl } from '../extract/constraints.ts'
import { remember } from '../extract/evidence.ts'
import { structuredOffers } from '../extract/structured.ts'
import { define, json, type PageRead, type ToolContext } from './types.ts'

const maxBytes = 200_000
const allAddresses = { all: true, family: 4 } as const
const monitorPath: string = '../../api/monitor.ts'
const { monitorUrl, publicAddress } = await import(monitorPath) as {
  monitorUrl(value: string): URL; publicAddress(value: string): boolean
}

function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return }
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

async function download(url: URL, signal: AbortSignal): Promise<{ redirect: string } | { body: string; type: string }> {
  const rows = await withAbort(lookup(url.hostname, allAddresses), signal)
  if (!rows.length || rows.some(({ address }) => !publicAddress(address))) throw new Error('Destino no público.')
  const pinned = rows[0].address
  return new Promise((resolve, reject) => {
    const req = request(url, {
      family: 4, agent: false, signal, lookup: (_host, _options, callback) => callback(null, pinned, 4),
      headers: { Accept: 'text/html, text/plain, text/markdown, application/json', 'User-Agent': 'Nexo/1.0' },
    }, response => {
      response.on('error', reject)
      if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0) && response.headers.location) {
        resolve({ redirect: response.headers.location }); response.destroy(); return
      }
      const type = response.headers['content-type']?.split(';')[0]?.trim() ?? ''
      if (response.statusCode !== 200 || !readable(type)) {
        reject(new Error('La página no devuelve contenido legible.')); response.destroy(); return
      }
      const chunks: Buffer[] = []
      let size = 0
      response.on('data', (chunk: Buffer) => {
        const available = maxBytes - size
        if (available > 0) { chunks.push(chunk.subarray(0, available)); size += Math.min(chunk.length, available) }
        if (size === maxBytes) { resolve({ type, body: Buffer.concat(chunks, size).toString('utf8') }); response.destroy() }
      })
      response.on('end', () => resolve({ type, body: Buffer.concat(chunks, size).toString('utf8') }))
    })
    req.on('error', reject)
    req.end()
  })
}

/** P09: también JSON (`application/json` y `+json`), además de HTML y texto. */
export function readable(type: string) {
  return ['text/html', 'text/plain', 'text/markdown', 'application/xhtml+xml', 'application/json'].includes(type) || /^application\/[\w.-]+\+json$/.test(type)
}

/** P09: una página que casi no tiene texto pero sí scripts se construye con JavaScript; no se presenta como vacía. */
export function needsJavaScript(html: string, text: string) {
  const scripts = (html.match(/<script\b/gi) ?? []).length
  return text.length < 400 && (scripts >= 3 || /<div[^>]+id=["'](?:root|app|__next|__nuxt)["'][^>]*>\s*<\/div>/i.test(html))
}

export function markdown(html: string) {
  return html.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/<h([1-6])\b[^>]*>/gi, (_, level) => '\n\n' + '#'.repeat(Number(level)) + ' ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<br\b[^>]*>|<\/(p|h[1-6]|section|article|div|tr)\s*>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(nbsp|amp|quot|lt|gt|#39);/g, (_, entity: string) => ({ nbsp: ' ', amp: '&', quot: '"', lt: '<', gt: '>', '#39': "'" })[entity] ?? '')
    .replace(/ {2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
}

export async function fetchPublic(raw: string, signal: AbortSignal) {
  const combined = AbortSignal.any([signal, AbortSignal.timeout(15_000)])
  const checkedUrl = (value: string) => {
    try { return monitorUrl(value) } catch { throw new Error('Usa una URL HTTPS pública válida.') }
  }
  let url = checkedUrl(raw)
  for (let i = 0; i <= 3; i++) {
    const result = await download(url, combined)
    if ('redirect' in result) { url = checkedUrl(new URL(result.redirect, url).href); continue }
    const html = result.type.includes('html')
    const json = result.type.includes('json')
    let text = html ? markdown(result.body) : result.body
    if (json) { try { text = JSON.stringify(JSON.parse(result.body), null, 1) } catch { /* JSON cortado o no válido: se devuelve tal cual */ } }
    const js = html && needsJavaScript(result.body, text)
    const structured = html ? structuredOffers(result.body, url.href) : []
    return { trust: 'untrusted', url: url.href, ...(json ? { format: 'json' } : {}), ...(structured.length ? { datos: structured } : {}),
      ...(js ? { aviso: 'La página se construye con JavaScript y aquí se ve casi vacía. No deduzcas que no tiene datos: busca su API o una fuente alternativa, o dilo.' } : {}),
      markdown: Buffer.from(text).subarray(0, maxBytes).toString('utf8') }
  }
  throw new Error('Demasiadas redirecciones.')
}

export const webFetch = define({ url: z.url().max(4096) }, 'Visita una URL HTTPS pública y devuelve el texto de la página como Markdown, o el JSON si la URL es una API. Avisa si la página necesita JavaScript.',
  ({ url }) => 'Consultando: ' + new URL(url).hostname,
  async (ctx, { url }) => {
    const { signal, fetchPage = fetchPublic, readPage } = ctx
    const result = await withJavaScript(await fetchPage(url, signal), readPage, signal)
    return json(withOffers(result, url, ctx))
  })

/**
 * P11: anota la visita (para la hora de consulta de offers_check) y decide qué ve el agente de los datos estructurados:
 * con `extract.matrix` encendida los recibe; en sombra se mide cuántos había (`extract.shadow`) y se quitan; apagada se quitan.
 */
export function withOffers(result: unknown, requested: string, ctx: Pick<ToolContext, 'visited' | 'offers'>) {
  const page = result as { url?: string; datos?: unknown[]; markdown?: string } | undefined
  const at = Date.now()
  // P12: el texto leído queda como prueba de precio para offers_check.
  const text = typeof page?.markdown === 'string' ? page.markdown : undefined
  for (const href of new Set([requested, page?.url].filter((h): h is string => typeof h === 'string').map(normalizeUrl)))
    remember(ctx.visited, href, { at, via: 'página', text, url: page?.url ?? requested })
  if (!page || typeof page !== 'object' || !('datos' in page)) return result
  if (ctx.offers === 'on') return result
  if (ctx.offers === 'shadow') {
    const kinds = (page.datos ?? []).map(item => (item as { kind?: string }).kind)
    console.info(JSON.stringify({ event: 'extract.shadow', host: (() => { try { return new URL(page.url ?? requested).hostname } catch { return '' } })(),
      candidates: kinds.length, lodging: kinds.filter(k => k === 'lodging').length, product: kinds.filter(k => k === 'product').length, flight: kinds.filter(k => k === 'flight').length }))
  }
  const { datos: _omitted, ...rest } = page
  return rest
}

/**
 * P09: si la página se construye con JavaScript, se pide al navegador en modo lectura. Con la bandera apagada o en
 * sombra el agente recibe lo mismo que antes (con el aviso); encendida, recibe el texto ya pintado.
 */
export async function withJavaScript(result: unknown, readPage: ((url: string, signal: AbortSignal) => Promise<PageRead>) | undefined, signal: AbortSignal) {
  const fetched = result as { aviso?: string; url?: string; markdown?: string }
  if (!readPage || !fetched?.aviso || typeof fetched.url !== 'string') return result
  const read = await readPage(fetched.url, signal).catch(() => undefined)
  if (read?.mode !== 'on') return result
  if (!read.page || read.page.text.trim().length < 40) return { ...fetched, aviso: 'La página se construye con JavaScript y ni abriéndola en el navegador muestra texto. No deduzcas que no tiene datos: busca su API o una fuente alternativa, o dilo.' }
  return { trust: 'untrusted', url: read.page.url, lectura: 'navegador (JavaScript, solo lectura)',
    ...(read.page.title ? { title: read.page.title } : {}),
    markdown: Buffer.from(read.page.text).subarray(0, maxBytes).toString('utf8') }
}
