import { OAuth2Client } from 'google-auth-library'
import { Problem } from './mission.ts'
import { z } from 'zod'
import type { RequestHandler } from 'express'
import { asUser, type UserIdentity } from './user-context.ts'

const issuer = 'https://cloud.google.com/iap'
type Claims = { email?: string; sub?: string; name?: string } | undefined

export function localOwnerEnabled(value: string | undefined, nodeEnv: string | undefined, storeMode: string) {
  if (value === undefined) return false
  if (nodeEnv === 'production') throw new Error('NEXO_LOCAL_OWNER no está permitido en producción.')
  if (value !== '1') throw new Error('NEXO_LOCAL_OWNER solo admite el valor 1.')
  if (storeMode !== 'memory') throw new Error('NEXO_LOCAL_OWNER requiere NEXO_STORE=memory.')
  return true
}

export class Owner {
  private audience?: string
  private client = new OAuth2Client()
  private verify: (assertion: string, audience: string) => Promise<Claims>
  private allowedEmails: Set<string>
  constructor(audience?: string, verify?: (assertion: string, audience: string) => Promise<Claims>, allowedEmails: string[] = []) {
    this.audience = audience
    this.allowedEmails = new Set(allowedEmails.map(email => email.toLowerCase()))
    this.verify = verify ?? (async (assertion, aud) => {
      const { pubkeys } = await this.client.getIapPublicKeys()
      return (await this.client.verifySignedJwtWithCertsAsync(assertion, pubkeys, aud, [issuer], 600)).getPayload()
    })
  }
  async require(assertion?: string) {
    if (this.audience && assertion && assertion.length <= 4096) {
      try {
        const claims = await this.verify(assertion, this.audience)
        if (claims?.email && this.allowedEmails.has(claims.email.toLowerCase()) && typeof claims.sub === 'string' && claims.sub && claims.sub.length <= 256)
          return { uid: claims.sub, email: claims.email.toLowerCase(), ...(typeof claims.name === 'string' ? { name: claims.name.slice(0, 100) } : {}) }
      } catch {}
    }
    throw new Problem(403, 'Se requiere la identidad verificada del titular.')
  }
}

export function authConfiguration(env: NodeJS.ProcessEnv = process.env) {
  const local = localOwnerEnabled(env.NEXO_LOCAL_OWNER, env.NODE_ENV, env.NEXO_STORE ?? 'firestore')
  const mode = env.NEXO_AUTH_MODE ?? (local ? 'local' : env.NEXO_OWNER_IAP_AUDIENCE ? 'iap' : undefined)
  if (mode !== 'iap' && mode !== 'local' && mode !== 'identity') throw new Error('Configura NEXO_AUTH_MODE=iap, identity o local; no se permite acceso anónimo.')
  if (mode === 'local' && !localOwnerEnabled('1', env.NODE_ENV, env.NEXO_STORE ?? 'firestore')) throw new Error('Modo local no permitido.')
  if (mode === 'iap' && local) throw new Error('NEXO_LOCAL_OWNER es incompatible con IAP.')
  const allowedEmails = (env.NEXO_ALLOWED_EMAILS ?? '').split(',').map(email => email.trim().toLowerCase()).filter(Boolean)
  if (mode === 'identity') {
    if (local || env.NEXO_OWNER_IAP_AUDIENCE || env.NEXO_ENTRYPOINT !== 'web')
      throw new Error('Identity Platform es exclusivo de la entrada web pública y no admite IAP ni acceso local.')
    if (!env.NEXO_IDENTITY_API_KEY || !env.NEXO_GOOGLE_CLIENT_ID || !env.NEXO_PUBLIC_ORIGIN)
      throw new Error('Identity Platform requiere NEXO_IDENTITY_API_KEY, NEXO_GOOGLE_CLIENT_ID y NEXO_PUBLIC_ORIGIN.')
    const url = new URL(env.NEXO_PUBLIC_ORIGIN)
    if (url.origin !== env.NEXO_PUBLIC_ORIGIN || (url.protocol !== 'https:' &&
      !(env.NODE_ENV !== 'production' && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))))
      throw new Error('NEXO_PUBLIC_ORIGIN debe ser un origen HTTPS sin ruta.')
    if (env.NEXO_INVITE_HASHES && !/^[a-f0-9]{64}(,[a-f0-9]{64})*$/.test(env.NEXO_INVITE_HASHES))
      throw new Error('NEXO_INVITE_HASHES debe contener huellas SHA-256 separadas por comas.')
  }
  if (mode === 'iap' && (!env.NEXO_OWNER_IAP_AUDIENCE || !z.array(z.email()).min(1).safeParse(allowedEmails).success))
    throw new Error('IAP requiere NEXO_OWNER_IAP_AUDIENCE y NEXO_ALLOWED_EMAILS.')
  return { local: mode === 'local', allowedEmails }
}

export function ownerMiddleware(owner: Owner, options: {
  local: boolean; protectAll?: boolean; prepare?: (user: UserIdentity) => Promise<void>
}): RequestHandler {
  return async (req, res, next) => {
    if (!options.protectAll && !/^\/v1(?:\/|$)/i.test(req.path)) { next(); return }
    const user = options.local ? { uid: 'local-owner', email: 'local@localhost' } : await owner.require(req.get('X-Goog-IAP-JWT-Assertion'))
    await options.prepare?.(user)
    res.locals.ownerVerified = true
    res.locals.user = user
    asUser(user, next)
  }
}
