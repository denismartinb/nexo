import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { connectorManifests, type ConnectorProvider } from './manifest.ts'
import type { OAuthTokenSet } from './token-store.ts'

export type OAuthCredentials = {
  clientId: string
  clientSecret: string
  redirectUri?: string
}

export type OAuthConfigMap = {
  google?: OAuthCredentials
  slack?: OAuthCredentials
  stateSecret?: string
}

export type OAuthPendingState = {
  uid: string
  provider: ConnectorProvider
  codeVerifier: string
  redirectUri: string
  createdAt: number
  expiresAt: number
}

export type FetchLike = typeof fetch

const googleProviders = new Set<ConnectorProvider>(['gmail', 'google_calendar', 'google_drive'])
const stateTtlMs = 10 * 60_000

export function isGoogleProvider(provider: ConnectorProvider) {
  return googleProviders.has(provider)
}

export function credentialsForProvider(provider: ConnectorProvider, config: OAuthConfigMap): OAuthCredentials | undefined {
  return isGoogleProvider(provider) ? config.google : config.slack
}

export function redactTokenText(text: string) {
  return text
    .replace(/\b(ya29\.[0-9A-Za-z._-]+|xox[baprs]-[0-9A-Za-z-]+|1\/\/[0-9A-Za-z._-]+)\b/g, '[REDACTED]')
    .replace(/(access_token|refresh_token|client_secret|authorization)\s*["':=]\s*["']?[^\s"',}]+/gi, '$1=[REDACTED]')
}

export class OAuthStateStore {
  private readonly secret: string
  private readonly entries = new Map<string, OAuthPendingState>()
  private readonly now: () => number
  constructor(secret?: string, now = Date.now) {
    this.secret = secret || randomBytes(32).toString('hex')
    this.now = now
  }
  issue(uid: string, provider: ConnectorProvider, redirectUri: string) {
    this.prune()
    const nonce = randomBytes(16).toString('base64url')
    const codeVerifier = randomBytes(32).toString('base64url')
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url')
    const mac = this.sign(nonce, uid, provider)
    const state = `${nonce}.${mac}`
    const createdAt = this.now()
    this.entries.set(state, { uid, provider, codeVerifier, redirectUri, createdAt, expiresAt: createdAt + stateTtlMs })
    return { state, codeVerifier, codeChallenge }
  }
  consume(state: string, uid: string, provider: ConnectorProvider): OAuthPendingState | undefined {
    this.prune()
    const entry = this.entries.get(state)
    if (!entry) return undefined
    const [nonce, mac] = state.split('.')
    if (!nonce || !mac) return undefined
    const expected = this.sign(nonce, uid, provider)
    const a = Buffer.from(mac)
    const b = Buffer.from(expected)
    if (a.length !== b.length || !timingSafeEqual(a, b)) return undefined
    if (entry.uid !== uid || entry.provider !== provider || entry.expiresAt <= this.now()) {
      this.entries.delete(state)
      return undefined
    }
    this.entries.delete(state)
    return entry
  }
  private sign(nonce: string, uid: string, provider: ConnectorProvider) {
    return createHmac('sha256', this.secret).update(`${nonce}:${uid}:${provider}`).digest('base64url')
  }
  private prune() {
    const now = this.now()
    for (const [key, entry] of this.entries) if (entry.expiresAt <= now) this.entries.delete(key)
  }
}

export function buildAuthorizationUrl(
  provider: ConnectorProvider,
  credentials: OAuthCredentials,
  redirectUri: string,
  state: string,
  codeChallenge: string,
) {
  const scopes = connectorManifests[provider].scopes.map(item => item.scope)
  if (isGoogleProvider(provider)) {
    const params = new URLSearchParams({
      client_id: credentials.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      scope: ['openid', 'email', ...scopes].join(' '),
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    })
    return `https://accounts.google.com/o/oauth2/v2/auth?${params}`
  }
  const params = new URLSearchParams({
    client_id: credentials.clientId,
    redirect_uri: redirectUri,
    user_scope: scopes.join(','),
    state,
  })
  return `https://slack.com/oauth/v2/authorize?${params}`
}

export async function exchangeCodeForTokens(
  provider: ConnectorProvider,
  credentials: OAuthCredentials,
  code: string,
  redirectUri: string,
  codeVerifier: string,
  fetchFn: FetchLike = fetch,
  now = Date.now,
): Promise<{ tokens: OAuthTokenSet; accountEmail?: string; accountLabel?: string; scopes: string[] }> {
  if (isGoogleProvider(provider)) {
    const body = new URLSearchParams({
      code,
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: codeVerifier,
    })
    const response = await fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    })
    if (!response.ok) throw new Error(`No se pudo completar el acceso OAuth con Google (${response.status}).`)
    const data = await response.json() as {
      access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; token_type?: string
    }
    if (!data.access_token) throw new Error('Google no devolvió un token de acceso válido.')
    const tokens: OAuthTokenSet = {
      accessToken: data.access_token,
      ...(data.refresh_token ? { refreshToken: data.refresh_token } : {}),
      ...(typeof data.expires_in === 'number' ? { expiresAt: now() + data.expires_in * 1000 } : {}),
      ...(data.scope ? { scope: data.scope } : {}),
      ...(data.token_type ? { tokenType: data.token_type } : {}),
    }
    const scopes = data.scope ? data.scope.split(/\s+/).filter(Boolean) : connectorManifests[provider].scopes.map(s => s.scope)
    let accountEmail: string | undefined
    try {
      const info = await fetchFn('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: `Bearer ${tokens.accessToken}` },
      })
      if (info.ok) {
        const profile = await info.json() as { email?: string }
        if (typeof profile.email === 'string' && profile.email) accountEmail = profile.email
      }
    } catch {}
    return { tokens, accountEmail, accountLabel: accountEmail, scopes }
  }

  const body = new URLSearchParams({
    code,
    client_id: credentials.clientId,
    client_secret: credentials.clientSecret,
    redirect_uri: redirectUri,
  })
  const response = await fetchFn('https://slack.com/api/oauth.v2.access', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })
  if (!response.ok) throw new Error(`No se pudo completar el acceso OAuth con Slack (${response.status}).`)
  const data = await response.json() as {
    ok?: boolean
    access_token?: string
    refresh_token?: string
    expires_in?: number
    scope?: string
    team?: { name?: string }
    authed_user?: { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string }
  }
  const accessToken = data.authed_user?.access_token ?? data.access_token
  if (!data.ok || !accessToken) throw new Error('Slack no devolvió un token de acceso válido.')
  const refreshToken = data.authed_user?.refresh_token ?? data.refresh_token
  const expiresIn = data.authed_user?.expires_in ?? data.expires_in
  const scope = data.authed_user?.scope ?? data.scope
  return {
    tokens: {
      accessToken,
      ...(refreshToken ? { refreshToken } : {}),
      ...(typeof expiresIn === 'number' ? { expiresAt: now() + expiresIn * 1000 } : {}),
      ...(scope ? { scope } : {}),
    },
    accountLabel: data.team?.name ?? 'Espacio de Slack',
    scopes: scope ? scope.split(',').map(s => s.trim()).filter(Boolean) : connectorManifests.slack.scopes.map(s => s.scope),
  }
}

export async function refreshAccessToken(
  provider: ConnectorProvider,
  credentials: OAuthCredentials,
  refreshToken: string,
  fetchFn: FetchLike = fetch,
  now = Date.now,
): Promise<OAuthTokenSet> {
  if (isGoogleProvider(provider)) {
    const body = new URLSearchParams({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    })
    const response = await fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    })
    if (!response.ok) throw new Error(`No se pudo renovar el acceso con Google (${response.status}).`)
    const data = await response.json() as { access_token?: string; expires_in?: number; scope?: string; token_type?: string }
    if (!data.access_token) throw new Error('Google no devolvió un token renovado válido.')
    return {
      accessToken: data.access_token,
      refreshToken,
      ...(typeof data.expires_in === 'number' ? { expiresAt: now() + data.expires_in * 1000 } : {}),
      ...(data.scope ? { scope: data.scope } : {}),
      ...(data.token_type ? { tokenType: data.token_type } : {}),
    }
  }

  const body = new URLSearchParams({
    client_id: credentials.clientId,
    client_secret: credentials.clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  })
  const response = await fetchFn('https://slack.com/api/oauth.v2.access', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })
  if (!response.ok) throw new Error(`No se pudo renovar el acceso con Slack (${response.status}).`)
  const data = await response.json() as { ok?: boolean; access_token?: string; refresh_token?: string; expires_in?: number }
  if (!data.ok || !data.access_token) throw new Error('Slack no devolvió un token renovado válido.')
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? refreshToken,
    ...(typeof data.expires_in === 'number' ? { expiresAt: now() + data.expires_in * 1000 } : {}),
  }
}

export async function revokeToken(provider: ConnectorProvider, token: string, fetchFn: FetchLike = fetch) {
  try {
    if (isGoogleProvider(provider)) {
      await fetchFn(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: 'POST' })
    } else {
      await fetchFn('https://slack.com/api/auth.revoke', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      })
    }
  } catch {
    // Best-effort revocation; local Secret Manager deletion always proceeds.
  }
}
