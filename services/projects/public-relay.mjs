import { createServer } from 'node:http'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import { pathToFileURL } from 'node:url'

const forwarded = ['Content-Type', 'Cache-Control', 'Content-Security-Policy', 'Cross-Origin-Resource-Policy',
  'Access-Control-Allow-Origin', 'X-Content-Type-Options', 'Referrer-Policy', 'Location']

export function publicRelay({ origin, callbacks, authenticate, fetcher = fetch }) {
  const endpoint = new URL('/internal/sites/serve', callbacks)
  if (new URL(origin).origin !== origin || !origin.startsWith('https:') ||
      new URL(callbacks).origin !== callbacks || !callbacks.startsWith('https:')) throw new Error('Origen de sitios no válido.')
  return async (request, clientIp) => {
    const url = new URL(request.url)
    if (url.origin !== origin || !/^\/(?:sites|p)\//.test(url.pathname) || !['GET', 'HEAD', 'POST'].includes(request.method)) return new Response(null, { status: 404 })
    if (!isIP(clientIp ?? '')) return new Response(null, { status: 503 })
    const chunks = []
    let bytes = 0
    if (request.body) {
      const reader = request.body.getReader()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.length
        if (bytes > 32768) { await reader.cancel(); return new Response(null, { status: 413 }) }
        chunks.push(value)
      }
    }
    const result = await fetcher(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25_000),
      headers: { Authorization: await authenticate(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: url.pathname + url.search, method: request.method, clientIp,
        contentType: request.headers.get('Content-Type') ?? '', body: Buffer.concat(chunks).toString('base64') }),
    })
    const headers = new Headers()
    for (const name of forwarded) { const value = result.headers.get(name); if (value) headers.set(name, value) }
    headers.set('X-Content-Type-Options', 'nosniff')
    headers.set('Referrer-Policy', 'no-referrer')
    return new Response(request.method === 'HEAD' || [204, 304].includes(result.status) ? null : result.body, { status: result.status, headers })
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { GoogleAuth } = await import('google-auth-library')
  const origin = process.env.NEXO_SITES_ORIGIN, callbacks = process.env.NEXO_SITES_CALLBACKS_ORIGIN
  const client = await new GoogleAuth().getIdTokenClient(callbacks)
  const relay = publicRelay({ origin, callbacks, authenticate: async () => (await client.getRequestHeaders()).get('Authorization') })
  createServer(async (incoming, outgoing) => {
    try {
      if (incoming.headers.host !== new URL(origin).host || !incoming.url?.startsWith('/') || incoming.url.startsWith('//')) {
        outgoing.writeHead(404).end(); return
      }
      // Google añade la dirección de origen al final; ignorar los prefijos aportados por el cliente.
      const ip = String(incoming.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim()
      const request = new Request(origin + incoming.url, { method: incoming.method, headers: incoming.headers,
        ...(!['GET', 'HEAD'].includes(incoming.method) ? { body: Readable.toWeb(incoming), duplex: 'half' } : {}) })
      const result = await relay(request, ip)
      outgoing.writeHead(result.status, Object.fromEntries(result.headers))
      if (result.body) Readable.fromWeb(result.body).pipe(outgoing)
      else outgoing.end()
    } catch {
      console.error('La pasarela de sitios no pudo completar una solicitud.')
      if (!outgoing.headersSent) outgoing.writeHead(503)
      outgoing.end()
    }
  }).listen(Number(process.env.PORT || 8080), '0.0.0.0')
}
