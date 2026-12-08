// P22 · API de Nexo Data en el origen propio de cada app publicada (`https://<slug>.<dominio>/api/…`).
// La sesión va en una cookie `__Host-` (solo ese origen, HttpOnly, SameSite=Strict); toda escritura exige además que
// `Origin` sea el de la app. En la dirección compartida (`/sites/<slug>/`) no se sirve: compartiría origen con otras apps.
import { ProjectError, requireValue } from './projects.mjs'

const COOKIE = '__Host-nexo_app'
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Content-Type': 'application/json' }
const json = (body, status = 200, extra = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { ...headers, ...extra } })
const cookie = (value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`

function readCookie(request) {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const [name, ...rest] = part.trim().split('=')
    if (name === COOKIE) return rest.join('=')
  }
}

/** Manejador de `/api/…` para una app concreta (`slug`), ya publicada y sin retirar. */
export function appDataApi({ data, parseJson }) {
  return async (request, slug) => {
    const url = new URL(request.url)
    const [api, resource, name, id, extra] = url.pathname.split('/').filter(Boolean)
    requireValue(api === 'api' && extra === undefined, 404, 'Ruta no encontrada.')
    const method = request.method
    if (method !== 'GET') requireValue(request.headers.get('Origin') === url.origin, 403, 'La solicitud no viene de esta app.')
    const body = async () => ['POST', 'PUT'].includes(method) ? parseJson(request) : {}

    if (resource === 'auth' && method === 'POST' && !id) {
      if (name === 'code') {
        await data.requestCode(slug, (await body()).email)
        return json({ ok: true, message: 'Si tu email tiene acceso, te hemos enviado un código.' }, 202)
      }
      if (name === 'verify') {
        const input = await body()
        const token = await data.verifyCode(slug, input.email, input.code)
        return json({ ok: true }, 200, { 'Set-Cookie': cookie(token, 30 * 86_400) })
      }
      if (name === 'logout') {
        const session = await data.session(slug, readCookie(request)).catch(() => undefined)
        if (session) await data.logout(slug, session.uk)
        return json(null, 204, { 'Set-Cookie': cookie('', 0) })
      }
    }

    const session = await data.session(slug, readCookie(request))
    if (resource === 'me' && !name) {
      if (method === 'GET') return json({ email: session.email, collections: Object.keys(session.app.manifest.collections),
        classify: !!session.app.manifest.classify, labels: session.app.manifest.classify?.labels ?? [] })
      if (method === 'DELETE') {
        await data.eraseUser(slug, session.uk)
        return json(null, 204, { 'Set-Cookie': cookie('', 0) })
      }
    }
    if (resource === 'export' && !name && method === 'GET') {
      return json(await data.exportUser(slug, session.uk), 200, { 'Content-Disposition': `attachment; filename="${slug}-datos.json"` })
    }
    if (resource === 'classify' && !name && method === 'POST') return json(await data.classify(session, (await body()).text))
    if (resource === 'data' && name) {
      if (!id && method === 'GET') return json({ items: await data.list(session, name) })
      if (!id && method === 'POST') {
        const input = await body()
        return json(await data.write(session, name, input.id, input.data, 'create'), 201)
      }
      if (id && method === 'GET') return json(await data.read(session, name, id))
      if (id && method === 'PUT') return json(await data.write(session, name, id, (await body()).data, 'update'))
      if (id && method === 'DELETE') {
        await data.write(session, name, id, undefined, 'delete')
        return json(null, 204)
      }
    }
    throw new ProjectError(404, 'Ruta no encontrada.')
  }
}
