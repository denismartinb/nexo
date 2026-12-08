import { createHmac, timingSafeEqual } from 'node:crypto'
import { ProjectError, newId, requireValue, validSlug } from './projects.mjs'

const seconds = 1000
const mime = Object.freeze({
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', png: 'image/png',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', wasm: 'application/wasm',
})
const typeFor = name => Object.hasOwn(mime, name.split('.').at(-1)) ? mime[name.split('.').at(-1)] : 'application/octet-stream'
const baseHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }
const response = (body, status = 200, headers = {}) => new Response(body, { status, headers: { ...baseHeaders, ...headers } })
const json = (body, status = 200) => response(JSON.stringify(body), status, { 'Content-Type': 'application/json' })

function httpsOrigin(value) {
  const parsed = new URL(value)
  if (parsed.protocol !== 'https:' || value !== parsed.origin) throw new Error('Se requiere un origen HTTPS sin ruta.')
  return value
}

function signed(secret, payload) { return createHmac('sha256', secret).update(payload).digest() }

export function previewTokens({ secret, now = Date.now }) {
  if (!secret || Buffer.byteLength(secret) < 32) throw new Error('Se requiere una clave de vista previa de al menos 32 bytes.')
  return {
    issue(uid, id, version, digest) {
      const payload = Buffer.from(JSON.stringify({ uid, id, version, digest, exp: now() + 600 * seconds })).toString('base64url')
      return payload + '.' + signed(secret, payload).toString('base64url')
    },
    read(token) {
      requireValue(/^[A-Za-z0-9_-]{1,1000}\.[A-Za-z0-9_-]{43}$/.test(token), 404, 'Vista previa no encontrada.')
      const [payload, signature] = token.split('.')
      const actual = Buffer.from(signature, 'base64url')
      const expected = signed(secret, payload)
      requireValue(actual.length === expected.length && timingSafeEqual(expected, actual), 404, 'Vista previa no encontrada.')
      const info = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
      requireValue(info.exp > now(), 404, 'Esta vista previa ha caducado.')
      return info
    },
  }
}

export async function parseJson(request) {
  requireValue(request.headers.get('Content-Type')?.split(';')[0] === 'application/json', 400, 'Se requiere JSON.')
  const reader = request.body?.getReader()
  requireValue(reader, 400, 'Se requiere un cuerpo JSON.')
  const chunks = []
  let bytes = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value.length
    if (bytes > 32 * 1024) {
      void reader.cancel()
      throw new ProjectError(413, 'El formulario es demasiado grande.')
    }
    chunks.push(value)
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!data || Object.getPrototypeOf(data) !== Object.prototype) throw new Error()
    return data
  } catch { throw new ProjectError(400, 'JSON no válido.') }
}

async function handle(work, onError) {
  try { return await work() } catch (error) {
    if (error instanceof ProjectError) {
      const code = { 400: 'invalid_request', 401: 'unauthenticated', 403: 'forbidden', 404: 'not_found',
        409: 'conflict', 410: 'gone', 413: 'too_large', 429: 'rate_limited', 503: 'unavailable' }[error.status] ?? 'unavailable'
      return json({ error: { code, message: error.message } }, error.status)
    }
    onError?.()
    return json({ error: { code: 'unavailable', message: 'No se pudo completar la operación.' } }, 503)
  }
}

export function projectsApi({ projects, publications, tokens, authenticate, appOrigin, previewOrigin, onError }) {
  appOrigin = httpsOrigin(appOrigin)
  previewOrigin = httpsOrigin(previewOrigin)
  if (appOrigin === previewOrigin) throw new Error('La vista previa debe usar un origen separado.')
  return async request => handle(async () => {
    const url = new URL(request.url)
    requireValue(url.origin === appOrigin, 404, 'Ruta no encontrada.')
    const segments = url.pathname.split('/').filter(Boolean)
    const [v1, resource, id, action, versionId, file] = segments
    requireValue(v1 === 'v1' && resource === 'projects' && segments.length <= 6, 404, 'Ruta no encontrada.')
    const session = await authenticate(request)
    requireValue(session?.uid, 401, 'Inicia sesión para abrir este proyecto.')
    const { uid } = session
    const get = request.method === 'GET'
    const post = request.method === 'POST'
    if (!get) requireValue(post && request.headers.get('Origin') === appOrigin, 403, 'La solicitud no viene de Nexo.')
    if (!id && get) return json(await projects.list(uid))
    if (!id && post) {
      const { title } = await parseJson(request)
      return json(await projects.create(uid, { title, id: request.headers.get('Idempotency-Key') ?? newId() }), 201)
    }
    if (resource === 'projects' && id && get && !action) {
      return json({ ...await projects.detail(uid, id), canPublish: !!(publications.sitesDomain || publications.sitesOrigin) })
    }
    if (action === 'versions' && get && /^[1-9][0-9]*$/.test(versionId)) {
      const version = Number(versionId)
      const build = await projects.version(uid, id, version)
      if (!file) return json({ version, digest: build.digest, at: build.at })
      if (file === 'preview') return json({ url: previewOrigin + '/p/' + tokens.issue(uid, id, version, build.digest) + '/index.html' })
      if (file === 'source.zip') return response(await projects.file(uid, id, version, file), 200,
        { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="proyecto-${id}-v${version}.zip"` })
      if (file === 'screenshot') return response(await projects.file(uid, id, version, 'screenshot.png'), 200, { 'Content-Type': 'image/png' })
    }
    if (id && post && !versionId) {
      if (action === 'publish' || action === 'rollback') {
        const { version, slug, approvalId, digest } = await parseJson(request)
        return approvalId ? json(await publications.publish(uid, id, { version, approvalId, digest, action, ownerEmail: session.email })) :
          json(await publications.propose({ uid, id, version, slug: action === 'publish' ? slug : undefined, action }), 202)
      }
      if (action === 'approve') {
        await publications.approve(uid, id, await parseJson(request))
        return response(null, 204)
      }
      if (action === 'unpublish') {
        await publications.unpublish(uid, id)
        return response(null, 204)
      }
      if (action === 'withdraw') {
        requireValue(session.canModerate === true, 403, 'No tienes permisos de moderación.')
        await publications.withdraw(id)
        return response(null, 204)
      }
    }
    throw new ProjectError(404, 'Ruta no encontrada.')
  }, onError)
}

export function privatePreview({ projects, tokens, appOrigin, onError }) {
  appOrigin = httpsOrigin(appOrigin)
  return async request => handle(async () => {
    const url = new URL(request.url)
    const match = /^\/p\/([^/]+)\/([\w@./-]+)$/.exec(url.pathname)
    requireValue(request.method === 'GET' && match && url.origin !== appOrigin, 404, 'Vista previa no encontrada.')
    const { uid, id, version, digest } = tokens.read(match[1])
    requireValue(typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest) &&
      (await projects.version(uid, id, version)).digest === digest, 404, 'Vista previa no encontrada.')
    return response(await projects.file(uid, id, version, 'dist', match[2]), 200, {
      'Content-Type': typeFor(match[2]),
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Content-Security-Policy': `sandbox allow-scripts; default-src 'none'; script-src ${url.origin} 'unsafe-inline'; style-src ${url.origin} 'unsafe-inline'; img-src ${url.origin} data: blob:; font-src ${url.origin} data:; media-src ${url.origin} blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors ${appOrigin}`,
    })
  }, onError)
}

// P21 · Política de un sitio publicado. Con subdominio propio la app es su propio origen y puede guardar datos en el
// navegador sin ver los de otras apps; en una dirección compartida (/sites/<slug>/) va en caja de arena y no guarda.
const recaptcha = 'https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/'
export function sitePolicy({ ownOrigin }) {
  const base = "default-src 'none'; script-src 'self' 'unsafe-inline' " + recaptcha + "; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; frame-src " + recaptcha + "; " +
    "connect-src 'self' " + recaptcha + "; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'"
  return ownOrigin ? base : base + '; sandbox allow-scripts allow-forms allow-popups allow-downloads'
}

const notice = '<!doctype html><html lang="es"><meta charset="utf-8"><title>Sitio retirado</title><main><h1>Sitio retirado</h1><p>Este sitio no está disponible tras una revisión de contenido denunciado.</p></main></html>'

export function publicSites({ publications, forms, captchaSiteKey, appData, onError }) {
  return async request => handle(async () => {
    const url = new URL(request.url)
    const pathSite = url.origin === publications.sitesOrigin && /^\/sites\/([^/]+)(?:\/(.*))?$/.exec(url.pathname)
    const suffix = '.' + publications.sitesDomain
    const slug = pathSite ? pathSite[1] : url.hostname.slice(0, -suffix.length)
    requireValue((pathSite || publications.sitesDomain && url.hostname.endsWith(suffix)) && validSlug(slug), 404, 'Sitio no encontrado.')
    const site = await publications.site(slug)
    if (site.withdrawn) return response(notice, 410, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" })
    requireValue(site.prefix, 404, 'Sitio no encontrado.')
    if (pathSite && pathSite[2] === undefined && ['GET', 'HEAD'].includes(request.method)) {
      return response(null, 308, { Location: url.pathname + '/' + url.search })
    }
    // P22 · Nexo Data: solo en el origen propio de la app; en la dirección compartida no hay datos.
    if (!pathSite && (url.pathname === '/api' || url.pathname.startsWith('/api/'))) {
      requireValue(appData, 404, 'Ruta no encontrada.')
      return appData(request, slug)
    }
    const sitePath = pathSite || url.pathname.startsWith('/sites/' + slug + '/') ? url.pathname : '/sites/' + slug + url.pathname
    if (sitePath === '/sites/' + slug + '/forms/config') {
      requireValue(['GET', 'HEAD'].includes(request.method), 404, 'Ruta no encontrada.')
      requireValue(captchaSiteKey, 503, 'El formulario todavía no está disponible.')
      return request.method === 'HEAD' ? response(null, 200, { 'Content-Type': 'application/json' }) :
        json({ provider: 'recaptcha-enterprise', siteKey: captchaSiteKey, action: 'contact' })
    }
    if (request.method === 'POST') {
      const match = /^\/sites\/([^/]+)\/forms\/([^/]+)$/.exec(sitePath)
      if (match?.[1] === slug) await forms.submit(slug, match[2], await parseJson(request), request)
      else if (sitePath === '/sites/' + slug + '/reports') await forms.report(slug, await parseJson(request), request)
      else throw new ProjectError(404, 'Ruta no encontrada.')
      return json({ ok: true }, 202)
    }
    requireValue(['GET', 'HEAD'].includes(request.method), 404, 'Ruta no encontrada.')
    const name = pathSite ? pathSite[2] || 'index.html' : url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
    requireValue(/^[\w@./-]+$/.test(name) && !name.split('/').some(part => !part || part === '.' || part === '..'), 404, 'Archivo no encontrado.')
    const asset = await publications.publicObjects.read(site.prefix + name)
    requireValue(asset, 404, 'Archivo no encontrado.')
    return response(request.method === 'HEAD' ? null : asset, 200, {
      'Content-Type': typeFor(name),
      'Cache-Control': 'public, max-age=0, s-maxage=15, must-revalidate',
      'Content-Security-Policy': sitePolicy({ ownOrigin: !pathSite }),
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    })
  }, onError)
}
