import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { BlockList, isIP } from 'node:net'

export class Rejected extends Error {
  constructor(status, message) { super(message); this.status = status }
}

export class BrowserStageError extends Error {
  constructor(stage, cause, category) {
    super('Falló una etapa del navegador.', { cause })
    this.stage = stage
    this.category = category
    if (stage !== 'preflight') this.status = cause?.status
  }
}

export function reportBrowserFailure(stage, error, category) {
  while (error instanceof BrowserStageError) {
    stage = error.stage
    category = error.category ?? category
    error = error.cause
  }
  const code = error?.cause?.code ?? error?.code
  const status = error?.response?.status ?? error?.status
  const http = Number.isInteger(status) && status >= 400 && status <= 599
  if (!category) {
    if (http) category = 'http'
    else if (error?.name === 'TimeoutError' || ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT'].includes(code))
      category = 'timeout'
    else if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) category = 'dns'
    else if (['ECONNREFUSED', 'ECONNRESET', 'ENETUNREACH', 'UND_ERR_SOCKET'].includes(code)) category = 'connection'
    else if (['ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_HAS_EXPIRED', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'].includes(code))
      category = 'tls'
    else category = error instanceof SyntaxError ? 'invalid_response' : 'unexpected'
  }
  console.warn(JSON.stringify({ stage, ...(http ? { status } : {}), category }))
}

const deny = new BlockList()
for (const [net, mask] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) deny.addSubnet(net, mask)

export function hostAllowed(hostname, hosts) {
  if (hosts.has(hostname)) return true
  for (const entry of hosts) if (entry.startsWith('*.') && hostname.endsWith(entry.slice(1))) return true
  return false
}

export function allowed(value, hosts) {
  let url
  try { url = new URL(value) } catch { throw new Rejected(400, 'URL no válida.') }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || isIP(url.hostname) ||
      !hostAllowed(url.hostname, hosts) || url.href.length > 800) throw new Rejected(403, 'Destino fuera de la lista permitida.')
  return url
}

export function publicTarget(value, blocked = new Set()) {
  let url
  try { url = new URL(value) } catch { throw new Rejected(400, 'URL no válida.') }
  const host = url.hostname.replace(/\.$/, '')
  if (url.protocol !== 'https:' || url.username || url.password || url.port || isIP(host) || host.startsWith('[') ||
      !host.includes('.') || /\.(localhost|local|internal|test|invalid|svc|cluster\.local|onion)$/.test(host) ||
      hostAllowed(host, blocked) || url.href.length > 4096) {
    throw new Rejected(403, 'Destino de red no permitido.')
  }
  return url
}

export function publicIp(address) { return isIP(address) === 4 && !deny.check(address) }

export class BrowserBudget {
  requests = 2000
  bytes = 200 * 1024 * 1024
  chargeRequest() {
    if (this.requests-- <= 0 || this.bytes <= 0) throw new Rejected(429, 'Límite de red de la sesión agotado.')
  }
  chargeBytes(bytes) {
    this.bytes -= bytes
    if (this.bytes < 0) throw new Rejected(429, 'Límite de red de la sesión agotado.')
  }
}

export async function fetchPinned(url, { method, headers, body, budget, signal = AbortSignal.timeout(8000) }) {
  budget.chargeRequest()
  if (body) budget.chargeBytes(body.length)
  const result = await lookup(url.hostname, { family: 4, all: true })
  signal.throwIfAborted()
  if (!result.length || result.some(({ address }) => !publicIp(address))) throw new Rejected(403, 'Destino no público.')
  const forwarded = Object.fromEntries(Object.entries(headers).filter(([name]) =>
    !/^(host|connection|proxy-.*|transfer-encoding|content-length|accept-encoding|upgrade|te|trailer)$/i.test(name)))
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method, signal, family: 4, agent: false,
      lookup: (_host, _options, callback) => callback(null, result[0].address, 4),
      headers: { ...forwarded, 'accept-encoding': 'identity', ...(body ? { 'content-length': body.length } : {}) },
    }, response => {
      const chunks = []
      let size = 0
      response.on('data', chunk => {
        try {
          budget.chargeBytes(chunk.length)
          size += chunk.length
          if (size > 48 * 1024 * 1024) throw new Rejected(413, 'Recurso demasiado grande.')
          chunks.push(chunk)
        } catch (error) { response.destroy(error) }
      })
      response.on('error', reject)
      response.on('end', () => {
        const headers = Object.fromEntries(Object.entries(response.headers).filter(([name, value]) =>
          typeof value === 'string' && !/^(connection|transfer-encoding|content-length|alt-svc|link|upgrade|te|trailer)$/i.test(name)))
        if (response.headers['set-cookie']) headers['set-cookie'] = response.headers['set-cookie'].join('\n')
        resolve({ status: response.statusCode, body: Buffer.concat(chunks), headers })
      })
    })
    req.on('error', reject)
    req.end(body)
  })
}

export async function fetchPage(url, { method = 'GET', body, signal = AbortSignal.timeout(8000) } = {}) {
  const result = await Promise.race([
    lookup(url.hostname, { family: 4, all: true }),
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
  ])
  if (!result.length || result.some(({ address }) => !publicIp(address))) throw new Rejected(403, 'Destino no público.')
  const bytes = body === undefined ? undefined : Buffer.from(body, 'utf8')
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method, signal, family: 4, agent: false,
      lookup: (_host, _options, callback) => callback(null, result[0].address, 4),
      headers: { Accept: '*/*', 'User-Agent': 'NexoBrowser/1.0', ...(bytes ? {
        'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': bytes.length,
      } : {}) },
    }, response => {
      if (!response.statusCode || response.statusCode >= 300 && response.statusCode < 400) {
        response.destroy(); reject(new Rejected(403, 'No se siguen redirecciones.')); return
      }
      const chunks = []
      let size = 0
      response.on('data', chunk => {
        size += chunk.length
        if (size > 1024 * 1024) response.destroy(new Rejected(413, 'Recurso demasiado grande.'))
        else chunks.push(chunk)
      })
      response.on('error', reject)
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks), headers: {
        'content-type': String(response.headers['content-type'] ?? 'application/octet-stream'),
        'content-security-policy': "default-src 'none'; img-src https: data:; style-src https: 'unsafe-inline'; font-src https:; base-uri 'none'; form-action 'none'; frame-src 'none'",
        'x-content-type-options': 'nosniff',
      } }))
    })
    req.on('error', reject)
    req.end(bytes)
  })
}
