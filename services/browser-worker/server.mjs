import { readFile } from 'node:fs/promises'
import { createServer as http } from 'node:http'
import { createServer as https } from 'node:https'
import { OAuth2Client } from 'google-auth-library'
import { isolatedLegacyActor, verifiedBrowserCaller } from './authorization.mjs'
import { BrowserSessions } from './browser.mjs'
import { Rejected } from './network.mjs'
import { PageReader } from './reader.mjs'

const preview = process.env.NEXO_BROWSER_PREVIEW === 'true'
const isolated = process.argv.includes('--isolated')
const hosts = new Set((process.env.NEXO_BROWSER_HOSTS ?? '').split(',').map(s => s.trim()).filter(Boolean))
const writes = new Set((process.env.NEXO_BROWSER_FORMS ?? '').split(',').map(s => s.trim()).filter(Boolean))
const sessions = new BrowserSessions({ hosts, writes, sandbox: !preview })
// P09: lectura con JavaScript de páginas públicas (solo GET, sin formularios). NEXO_BROWSER_BLOCKED excluye hosts.
const reader = new PageReader({ sandbox: !preview, blocked: new Set((process.env.NEXO_BROWSER_BLOCKED ?? '').split(',').map(s => s.trim()).filter(Boolean)) })
const oauth = new OAuth2Client()
const caller = process.env.NEXO_BROWSER_CALLER
const identities = { web: caller, callbacks: process.env.NEXO_BROWSER_CALLBACKS_CALLER }
const key = process.env.NEXO_BROWSER_HMAC_KEY
const projectPreview = !preview && process.env.NEXO_PROJECT_PREVIEW === 'true'
const previewEndpoint = isolated ? 'http://nexo-agente-browser-preview.nexo-agente-browser.svc.cluster.local:8080/check'
  : 'http://nexo-project-preview.nexo.svc.cluster.local:8080/check'
const audience = 'nexo-browser-worker'
if (!preview && (!caller || !process.env.NEXO_BROWSER_TLS)) throw Error('Identidad y TLS son obligatorios.')
if (isolated && (preview || !identities.callbacks || identities.callbacks === identities.web || (key?.length ?? 0) < 32))
  throw Error('El navegador aislado requiere TLS, identidades separadas y delegación HMAC.')

async function body(req, limit = 4096) {
  if (req.headers['content-type'] !== 'application/json') throw new Rejected(415, 'Se requiere JSON.')
  let data = ''
  for await (const part of req) {
    data += part
    if (Buffer.byteLength(data) > limit) throw new Rejected(413, 'Solicitud demasiado grande.')
  }
  try { return JSON.parse(data) } catch { throw new Rejected(400, 'Solicitud no válida.') }
}

function checkAction(action) {
  if (!action || !Number.isSafeInteger(action.revision) || action.revision < 1) throw new Rejected(400, 'Versión no válida.')
  switch (action.kind) {
    case 'take': case 'resume': return
    case 'finish': if (typeof action.summary === 'string' && action.summary.length <= 1200) return; break
    case 'navigate': if (typeof action.url === 'string' && action.url.length <= 800) return; break
    case 'fill': if (Number.isInteger(action.index) && action.index >= 0 && typeof action.value === 'string' && action.value.length <= 300) return; break
    case 'prepare': if (Number.isInteger(action.index) && action.index >= 0 && action.index < 12) return; break
    case 'decision': if (typeof action.id === 'string' && ['approve', 'reject'].includes(action.choice)) return; break
  }
  throw new Rejected(400, 'Acción no válida.')
}

function send(res, status, result) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(result))
}
async function handle(req, res) {
  try {
    if (req.method === 'GET' && req.url === '/health') return send(res, 200, { ok: true })
    let authenticated
    if (isolated) authenticated = await verifiedBrowserCaller(req.headers.authorization, identities)
    else if (!preview) {
      const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1]
      const identity = bearer ? await oauth.verifyIdToken({ idToken: bearer, audience }).then(token => token.getPayload()).catch(() => null) : null
      if (identity?.email !== caller || identity?.email_verified !== true) throw new Rejected(401, 'Identidad no autorizada.')
    }
    if (req.method === 'POST' && req.url === '/inspect') {
      const { html } = await body(req, 96_000) ?? {}
      if (typeof html !== 'string' || !html || Buffer.byteLength(html) > 90_000) throw new Rejected(400, 'Entregable no válido.')
      return send(res, 200, await sessions.inspect(html))
    }
    if (req.method === 'POST' && req.url === '/read') {
      const { url } = await body(req) ?? {}
      if (typeof url !== 'string' || url.length > 4096) throw new Rejected(400, 'URL no válida.')
      return send(res, 200, await reader.read(url))
    }
    if (projectPreview && req.method === 'POST' && req.url === '/project-preview') {
      const input = await body(req, 750_000)
      const result = await fetch(previewEndpoint, {
        method: 'POST', body: JSON.stringify(input), headers: { 'Content-Type': 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(30_000),
      })
      return send(res, result.status, result.ok ? await result.json() : {})
    }
    const parts = /^\/sessions\/([a-f0-9]{64})(?:\/(action))?$/.exec(req.url ?? '')
    if (!parts) throw new Rejected(404, 'Ruta inexistente.')
    const [, id, endpoint] = parts
    if (!endpoint && req.method === 'GET') {
      const view = sessions.get(id).view
      if (!view) throw new Rejected(409, 'El navegador está iniciando.')
      return send(res, 200, view)
    }
    if (!endpoint && req.method === 'POST') return send(res, 200, await sessions.create(id, (await body(req))?.url))
    if (endpoint === 'action' && req.method === 'POST') {
      const payload = await body(req)
      const action = payload?.action
      const actor = isolated ? isolatedLegacyActor({ ...identities, caller: authenticated, key, session: id }, payload) : payload?.actor
      if (actor !== 'agent' && actor !== 'user') throw new Rejected(400, 'Actor no válido.')
      checkAction(action)
      return send(res, 200, await sessions.action(id, actor, action))
    }
    throw new Rejected(405, 'Operación no disponible.')
  } catch (error) {
    return send(res, error instanceof Rejected ? error.status : 502,
      { error: error instanceof Rejected ? error.message : 'No se pudo completar la operación de navegador.' })
  }
}
const tls = process.env.NEXO_BROWSER_TLS
const listener = preview ? http(handle) : https({ minVersion: 'TLSv1.2', cert: await readFile(tls + '/tls.crt'), key: await readFile(tls + '/tls.key') }, handle)
listener.requestTimeout = 35_000
listener.listen(8443, preview ? '127.0.0.1' : '0.0.0.0')
