import { createHash } from 'node:crypto'
import { Firestore } from '@google-cloud/firestore'
import express, { type CookieOptions, type Express } from 'express'
import { OAuth2Client } from 'google-auth-library'
import { z } from 'zod'
import type { Accounts } from './accounts.ts'
import type { Config } from './config.ts'
import { firestoreCollectionName } from './firestore-collections.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { Problem } from './mission.ts'
import { asUser, identityUidPrefix, type UserIdentity } from './user-context.ts'

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const certificateUrl = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
const maxSessionMs = 55 * 60_000
const sessionInput = z.object({ credential: z.string().min(1).max(8192), invite: z.string().trim().max(128).optional() }).strict()
type IdentityProvider = { verify(token: string): Promise<UserIdentity>; exchange(credential: string): Promise<string>; erase?(token: string): Promise<void> }

function provider(config: Config): IdentityProvider {
  const client = new OAuth2Client()
  const issuer = 'https://securetoken.google.com/' + config.project
  let certificates: Record<string, string> = {}
  let validUntil = 0
  let pending: Promise<void> | undefined
  async function updateCertificates() {
    const response = await fetch(certificateUrl, { signal: AbortSignal.timeout(5000) })
    if (!response.ok) throw new Problem(503, 'El acceso con Google no está disponible temporalmente.')
    certificates = await response.json() as Record<string, string>
    const seconds = Number(response.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1] ?? 0)
    validUntil = Date.now() + seconds * 1000
  }
  return {
    async erase(token) {
      const response = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:delete?key=' + encodeURIComponent(config.env.NEXO_IDENTITY_API_KEY!), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000), body: JSON.stringify({ idToken: token }),
      })
      if (!response.ok) throw new Problem(503, 'No se pudo eliminar la identidad. Vuelve a intentarlo.')
    },
    async exchange(credential) {
      try {
        await client.verifyIdToken({ idToken: credential, audience: config.env.NEXO_GOOGLE_CLIENT_ID! })
      } catch { throw new Problem(401, 'No se ha podido verificar la cuenta de Google.') }
      const response = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=' +
        encodeURIComponent(config.env.NEXO_IDENTITY_API_KEY!), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ requestUri: config.env.NEXO_PUBLIC_ORIGIN, returnSecureToken: true,
          postBody: new URLSearchParams({ providerId: 'google.com', id_token: credential }).toString() }),
      })
      if (response.status >= 500 || response.status === 429) throw new Problem(503, 'El acceso con Google no está disponible temporalmente.')
      const result = z.object({ idToken: z.string() }).safeParse(await response.json())
      if (!response.ok || !result.success) throw new Problem(401, 'No se ha podido verificar la cuenta de Google.')
      return result.data.idToken
    },
    async verify(token) {
      if (!token || token.length > 8192) throw new Problem(401, 'Inicia sesión con Google.')
      if (Date.now() >= validUntil) {
        pending ??= updateCertificates().finally(() => { pending = undefined })
        await pending
      }
      try {
        const claims = (await client.verifySignedJwtWithCertsAsync(token, certificates, config.project, [issuer])).getPayload()
        const firebase = (claims as { firebase?: { sign_in_provider?: string; tenant?: string } } | undefined)?.firebase
        if (firebase?.sign_in_provider === 'google.com' && !firebase.tenant && claims?.email_verified &&
            claims.email && claims.sub && claims.sub.length <= 128 && Date.now() < claims.exp * 1000)
          return { uid: identityUidPrefix + claims.sub, email: claims.email.toLowerCase(), ...(claims.name ? { name: claims.name.slice(0, 100) } : {}) }
      } catch {}
      throw new Problem(401, 'Inicia sesión con Google.')
    },
  }
}

class Admissions {
  private readonly memory = new Set<string>()
  private readonly waiting = new Map<string, UserIdentity>()
  private readonly collection?: FirebaseFirestore.CollectionReference
  private readonly allowed: Set<string>
  private readonly invites: Set<string>
  constructor(config: Config) {
    this.allowed = new Set(config.authConfig.allowedEmails)
    this.invites = new Set(config.env.NEXO_INVITE_HASHES?.split(','))
    if (!config.memoryMode) this.collection = new Firestore({ projectId: config.project, databaseId: firestoreDatabaseId(config.env) })
      .collection(firestoreCollectionName('betaAdmissions', config.env))
  }
  async admit(user: UserIdentity, code?: string) {
    if (this.allowed.has(user.email)) return true
    const key = 'user-' + sha256(user.uid)
    const hash = code ? sha256(code) : undefined
    const invite = hash && this.invites.has(hash) ? 'invite-' + hash : undefined
    if (!this.collection) {
      if (this.memory.has(key)) return true
      if (!invite || this.memory.has(invite)) return false
      this.memory.add(invite)
      this.memory.add(key)
      this.waiting.delete(key)
      return true
    }
    const collection = this.collection
    const member = collection.doc(key)
    if (!invite) return (await member.get()).exists
    return collection.firestore.runTransaction(async tx => {
      if ((await tx.get(member)).exists) return true
      const use = collection.doc(invite)
      if ((await tx.get(use)).exists) return false
      tx.create(use, { used: true })
      tx.create(member, { userId: user.uid })
      tx.delete(collection.doc('waiting-' + sha256(user.uid)))
      return true
    })
  }
  async waitlist(user: UserIdentity) {
    const key = 'waiting-' + sha256(user.uid)
    if (!this.collection) { this.waiting.set(key, user); return }
    const collection = this.collection
    await collection.firestore.runTransaction(async tx => {
      const [member, waiting] = await tx.getAll(collection.doc('user-' + sha256(user.uid)), collection.doc(key))
      if (!member.exists && !waiting.exists) tx.create(waiting.ref, { userId: user.uid, email: user.email, requestedAt: Date.now() })
    })
  }
  eraseMemory(uid: string) {
    const key = sha256(uid)
    this.memory.delete('user-' + key)
    this.waiting.delete('waiting-' + key)
  }
}

function readCookie(header: string | undefined, name: string) {
  return header?.split(';').map(value => value.trim()).find(value => value.startsWith(name + '='))?.slice(name.length + 1)
}

export function registerIdentity(app: Express, config: Config, accounts: Pick<Accounts, 'isDeleted'>, identity: IdentityProvider = provider(config)) {
  const admissions = new Admissions(config)
  const origin = config.env.NEXO_PUBLIC_ORIGIN!
  const secure = origin.startsWith('https:')
  const name = secure ? '__Host-nexo-session' : 'nexo-local-session'
  const cookie: CookieOptions = { httpOnly: true, secure, sameSite: 'strict', path: '/' }
  app.get('/auth/config', (_req, res) => res.set('Cache-Control', 'no-store').json({ googleClientId: config.env.NEXO_GOOGLE_CLIENT_ID }))
  app.post(['/auth/session', '/auth/logout'], (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (req.get('Origin') !== origin) throw new Problem(403, 'Origen no autorizado.')
    if (!req.is('application/json')) throw new Problem(415, 'Se requiere application/json.')
    next()
  }, express.json({ limit: '12kb' }))
  app.post('/auth/session', async (req, res) => {
    const { credential, invite } = sessionInput.parse(req.body)
    const token = await identity.exchange(credential)
    const user = await identity.verify(token)
    if (await accounts.isDeleted(user.uid)) {
      res.cookie(name, token, { ...cookie, maxAge: maxSessionMs }).json({ signedIn: true }); return
    }
    if (!await admissions.admit(user, invite)) {
      await admissions.waitlist(user)
      res.status(403).json({ waitlisted: true, error: 'La beta es por invitación. Introduce un código válido para continuar.' }); return
    }
    res.cookie(name, token, { ...cookie, maxAge: maxSessionMs }).json({ signedIn: true })
  })
  app.post('/auth/logout', (_req, res) => res.clearCookie(name, cookie).json({ signedIn: false }))
  app.use(async (req, res, next) => {
    if (!/^\/v1(?:\/|$)/i.test(req.path)) { next(); return }
    res.set('Cache-Control', 'no-store')
    const token = readCookie(req.get('Cookie'), name)
    if (!token) throw new Problem(401, 'Inicia sesión con Google.')
    const user = await identity.verify(token)
    const deleted = await accounts.isDeleted(user.uid)
    if (deleted && !/^\/v1\/me\/(?:delete|account-status)\/?$/i.test(req.path)) throw new Problem(403, 'Esta cuenta se está eliminando.')
    if (!deleted && !await admissions.admit(user)) throw new Problem(403, 'La beta es por invitación.')
    res.locals.user = user
    res.locals.eraseIdentity = async () => {
      await identity.erase?.(token)
      admissions.eraseMemory(user.uid)
      res.clearCookie(name, cookie)
    }
    asUser(user, next)
  })
}
