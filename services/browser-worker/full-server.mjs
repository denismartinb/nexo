import { readFile } from 'node:fs/promises'
import { createServer as http } from 'node:http'
import { createServer as https } from 'node:https'
import { authorizedActor, verifiedBrowserCaller } from './authorization.mjs'
import { BrowserArtifacts } from './full-artifacts.mjs'
import { proxyJob } from './full-jobs.mjs'
import { FullSession } from './full-session.mjs'
import { publicTarget, Rejected } from './network.mjs'

const env = process.env
const mode = env.NEXO_BROWSER_MODE
if (!['broker', 'session', 'local'].includes(mode)) throw Error('Modo del navegador no configurado.')
const sessions = new Map()
const closedSessions = new Map()
const users = new Map()
const identities = { web: env.NEXO_BROWSER_CALLER, callbacks: env.NEXO_BROWSER_CALLBACKS_CALLER }
if (mode === 'broker' && (!identities.web || !identities.callbacks || identities.web === identities.callbacks ||
    (env.NEXO_BROWSER_HMAC_KEY?.length ?? 0) < 32)) throw Error('Identidades y delegación del navegador obligatorias.')
const blocked = new Set((env.NEXO_BROWSER_BLOCKED ?? '').split(',').map(host => host.trim().toLowerCase()).filter(Boolean))
const agent = new Set(['navigate', 'snapshot', 'click', 'type', 'press', 'select', 'scroll', 'wait', 'tabs', 'download', 'upload', 'request_user', 'request_credential', 'close'])
const user = new Set(['take', 'resume', 'input', 'decision', 'revoke_approval', 'navigate', 'scroll', 'close', 'submit_credential', 'skip_credential', 'fillCredential', 'recover_credential'])

function send(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(value))
}
async function readBody(req, limit = 8192) {
  if (req.headers['content-type'] !== 'application/json') throw new Rejected(415, 'Se requiere JSON.')
  let value = ''
  for await (const chunk of req) {
    value += chunk
    if (Buffer.byteLength(value) > limit) throw new Rejected(413, 'Solicitud demasiado grande.')
  }
  try { return JSON.parse(value) } catch { throw new Rejected(400, 'JSON no válido.') }
}
const str = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max
const num = (v, min, max) => Number.isInteger(v) && v >= min && v <= max
function checkAction(action, endpoint) {
  if (!action || Object.hasOwn(action, 'actor') || !(endpoint === 'control' ? user : agent).has(action.kind) ||
      !num(action.revision, 1, Number.MAX_SAFE_INTEGER)) return false
  switch (action.kind) {
    case 'snapshot': case 'download': case 'take': case 'resume': case 'revoke_approval': return true
    case 'navigate': return str(action.url, 4096)
    case 'click': case 'request_credential': return num(action.ref, 1, Number.MAX_SAFE_INTEGER)
    case 'skip_credential': return str(action.id, 36) && (action.manual === undefined || action.manual === true)
    case 'recover_credential': return str(action.url, 4096) && str(action.origin, 300) &&
      (action.recipientOrigin === undefined || str(action.recipientOrigin, 300))
    case 'fillCredential':
      if (action.field !== 'otp' || !str(action.fieldRef, 36)) return false
      // fall through
    case 'submit_credential': return str(action.id, 36) && str(action.origin, 300) && str(action.box?.ciphertext, 6400) &&
      (action.recipientOrigin === undefined || str(action.recipientOrigin, 300)) &&
      str(action.box?.publicKey, 100) && str(action.box?.nonce, 16) && str(action.box?.tag, 24)
    case 'type': return num(action.ref, 1, Number.MAX_SAFE_INTEGER) && str(action.text, 1000)
    case 'select': return num(action.ref, 1, Number.MAX_SAFE_INTEGER) && str(action.value, 250)
    case 'press': return str(action.key, 15)
    case 'scroll': return num(action.delta, -1800, 1800)
    case 'wait': return str(action.text, 200) || num(action.ms, 0, 2500)
    case 'tabs': return action.operation === 'list' || (action.operation === 'new' && (action.url === undefined || str(action.url, 4096))) ||
      (['switch', 'close'].includes(action.operation) && str(action.tab, 36))
    case 'upload': return num(action.ref, 1, Number.MAX_SAFE_INTEGER) && str(action.path, 300)
    case 'request_user': return str(action.reason, 250)
    case 'close': return action.summary === undefined || str(action.summary, 1200)
    case 'decision': return str(action.id, 36) && ['approve', 'reject', 'approve_all'].includes(action.choice)
    case 'input':
      return action.event === 'click' && num(action.x, 0, 959) && num(action.y, 0, 599) ||
        action.event === 'key' && str(action.key, 15) || action.event === 'text' && str(action.text, 1000)
  }
}
async function handle(req, res) {
  try {
    if (req.method === 'GET' && req.url === '/health') return send(res, 200, { ok: true })
    const match = /^\/operations\/([a-f0-9]{64})\/(open|observe|status|approval|agent|control|redact)$/.exec(req.url ?? '')
    if (!match || req.method !== (['observe', 'status', 'approval'].includes(match[2]) ? 'GET' : 'POST')) throw new Rejected(404, 'Ruta inexistente.')
    const [, id, endpoint] = match
    const caller = mode === 'broker'
      ? await verifiedBrowserCaller(req.headers.authorization, identities, env.NEXO_BROWSER_FULL_AUDIENCE || undefined) : undefined
    if (caller && endpoint === 'status' && caller !== identities.web) throw new Rejected(403, 'Identidad no autorizada.')
    if (caller && endpoint === 'redact' && caller !== identities.callbacks) throw new Rejected(403, 'Identidad no autorizada.')
    const data = req.method === 'POST' ? await readBody(req, endpoint === 'redact' ? 262_144 : undefined) : undefined
    if (endpoint === 'redact' && (!Array.isArray(data) || data.length > 4096 || data.some(value => typeof value !== 'string')))
      throw new Rejected(400, 'Texto no válido.')
    const action = endpoint === 'control' ? data?.action : data
    if (endpoint === 'open') {
      if (!str(data?.uid, 300) || !str(data?.url, 4096) || (data.recover !== undefined && data.recover !== true))
        throw new Rejected(400, 'Misión no válida.')
      if (caller && data.recover && caller !== identities.web) throw new Rejected(403, 'Identidad no autorizada.')
      publicTarget(data.url, blocked)
    }
    if (['agent', 'control'].includes(endpoint) && (!checkAction(action, endpoint) || Object.hasOwn(data, 'actor'))) {
      throw new Rejected(400, 'Acción no válida.')
    }
    if (mode === 'broker') {
      let payload = data
      if (endpoint === 'control') {
        const actor = authorizedActor({ ...identities, caller, key: env.NEXO_BROWSER_HMAC_KEY,
          session: id, action, delegation: data.delegation })
        if (actor !== 'user') throw new Rejected(403, 'Falta autorización de usuario.')
        payload = { action, user: data.delegation.user }
      }
      const result = await proxyJob(id, endpoint, payload)
      return send(res, result.status, result.data)
    }
    if (mode === 'session' && id !== env.NEXO_BROWSER_SESSION) throw new Rejected(404, 'Sesión inexistente.')
    if (endpoint === 'open' && data.recover && sessions.get(id)?.user === data.uid && closedSessions.has(id)) {
      clearTimeout(closedSessions.get(id))
      closedSessions.delete(id)
      sessions.delete(id)
    }
    if (endpoint === 'open' && !sessions.has(id)) {
      if (mode === 'session' && data.uid !== env.NEXO_BROWSER_UID) throw new Rejected(404, 'Sesión inexistente.')
      const session = new FullSession({ id, user: data.uid, blocked, sandbox: mode !== 'local',
        work: mode === 'local' ? '/tmp/nexo-browser-fixtures/' + id : '/work',
        artifacts: mode === 'local' ? {
          load: uid => users.get(uid),
          save: (uid, state) => users.set(uid, state),
        } : new BrowserArtifacts({ bucket: env.NEXO_BROWSER_BUCKET, ring: env.NEXO_BROWSER_KMS_RING }),
        onClose: () => {
          closedSessions.set(id, setTimeout(() => {
            closedSessions.delete(id)
            sessions.delete(id)
            if (mode === 'session') process.exit(0)
          }, 25_000).unref())
        },
      })
      session.frameSequence = Date.now()
      session.ready = session.open(data.url)
      sessions.set(id, session)
    }
    const session = sessions.get(id)
    if (!session) throw new Rejected(404, 'Sesión inexistente.')
    if ((endpoint === 'open' && data.uid !== session.user) ||
        (mode === 'session' && endpoint === 'control' && data.user !== session.user)) throw new Rejected(404, 'Sesión inexistente.')
    await session.ready
    if (endpoint === 'redact') return send(res, 200, session.redactCredentialText(data))
    if (endpoint === 'status') return send(res, 200, session.view())
    if (endpoint === 'approval') {
      const { revision, phase, expiresAt, approval, frameSequence } = session.view()
      return send(res, 200, { id, revision, phase, expiresAt, frameSequence, approval, url: '', title: '', width: 0, height: 0 })
    }
    if (['open', 'observe'].includes(endpoint)) return send(res, 200, await session.observe())
    const view = await session.action(endpoint === 'agent' ? 'agent' : 'user', action)
    return send(res, 200, view)
  } catch (error) {
    const status = error instanceof Rejected ? error.status : 502
    if (!res.headersSent) send(res, status, { error: error instanceof Rejected ? error.message : 'No se pudo operar el navegador.' })
  }
}

const tls = env.NEXO_BROWSER_TLS
const listener = mode === 'broker'
  ? https({ minVersion: 'TLSv1.2', cert: await readFile(tls + '/tls.crt'), key: await readFile(tls + '/tls.key') }, handle)
  : http(handle)
listener.requestTimeout = 25_000
listener.listen(Number(env.PORT ?? (mode === 'broker' ? 8443 : 8080)), mode === 'local' ? '127.0.0.1' : '0.0.0.0')
if (mode === 'session') setTimeout(() => { if (!sessions.size) process.exit(0) }, 90_000).unref()
