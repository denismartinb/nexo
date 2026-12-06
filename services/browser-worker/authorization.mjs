import { createHmac, timingSafeEqual } from 'node:crypto'
import { OAuth2Client } from 'google-auth-library'
import { Rejected } from './network.mjs'

const oauth = new OAuth2Client()
const audience = 'nexo-agente-browser-worker'

export async function verifiedBrowserCaller(authorization, { web, callbacks }) {
  if (!web || !callbacks || web === callbacks) throw new Rejected(503, 'Identidades del operador no configuradas.')
  const idToken = /^Bearer (\S{1,4096})$/.exec(authorization ?? '')?.[1]
  const identity = idToken ? await oauth.verifyIdToken({ idToken, audience })
    .then(ticket => ticket.getPayload()).catch(() => undefined) : undefined
  if (identity?.email_verified !== true || (identity.email !== web && identity.email !== callbacks)) {
    throw new Rejected(401, 'Identidad no autorizada.')
  }
  return identity.email
}

export function authorizedActor({ caller, web, callbacks, key, session, action, delegation, now = Date.now() }) {
  if (!caller || (caller !== web && caller !== callbacks)) throw new Rejected(403, 'Identidad no autorizada.')
  if (delegation === undefined && ['fill', 'prepare', 'finish'].includes(action.kind)) return 'agent'
  if (caller === web && typeof key === 'string' && key.length >= 32 && action.kind !== 'finish' &&
      typeof delegation?.user === 'string' && delegation.user.length > 0 && delegation.user.length <= 256 &&
      Number.isSafeInteger(delegation.expires) && delegation.expires > now && delegation.expires <= now + 30_000 &&
      typeof delegation.mac === 'string' && /^[a-f0-9]{64}$/.test(delegation.mac)) {
    const expected = createHmac('sha256', key).update(JSON.stringify([
      'nexo-browser-user-v1', session, delegation.user, delegation.expires, action,
    ])).digest()
    if (timingSafeEqual(expected, Buffer.from(delegation.mac, 'hex'))) return 'user'
  }
  throw new Rejected(403, 'Falta autorización de usuario.')
}

export function isolatedLegacyActor(context, payload) {
  if (!payload || typeof payload !== 'object' || Object.hasOwn(payload, 'actor') || !payload.action ||
      typeof payload.action !== 'object' || Object.hasOwn(payload.action, 'actor'))
    throw new Rejected(400, 'Acción no válida.')
  return authorizedActor({ ...context, action: payload.action, delegation: payload.delegation })
}
