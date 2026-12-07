import { createHash } from 'node:crypto'
import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'
import type { ConnectorProvider } from './manifest.ts'

export const tokenSetSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).optional(),
  expiresAt: z.number().int().positive().optional(),
  scope: z.string().optional(),
  tokenType: z.string().optional(),
})
export type OAuthTokenSet = z.infer<typeof tokenSetSchema>

export interface TokenStore {
  secretRefFor(uid: string, provider: ConnectorProvider): string
  save(uid: string, provider: ConnectorProvider, tokens: OAuthTokenSet): Promise<string>
  load(uid: string, provider: ConnectorProvider): Promise<OAuthTokenSet | undefined>
  delete(uid: string, provider: ConnectorProvider): Promise<void>
}

export function connectorSecretId(uid: string, provider: ConnectorProvider) {
  const hash = createHash('sha256').update(uid).digest('hex').slice(0, 16)
  const slug = provider.replace(/_/g, '-')
  return `nexo-agente-conn-${hash}-${slug}`
}

export class MemoryTokenStore implements TokenStore {
  private readonly tokens = new Map<string, OAuthTokenSet>()
  secretRefFor(uid: string, provider: ConnectorProvider) {
    return `memory://secrets/${connectorSecretId(uid, provider)}`
  }
  async save(uid: string, provider: ConnectorProvider, tokens: OAuthTokenSet) {
    const parsed = tokenSetSchema.parse(tokens)
    const ref = this.secretRefFor(uid, provider)
    this.tokens.set(ref, { ...parsed })
    return ref
  }
  async load(uid: string, provider: ConnectorProvider) {
    const stored = this.tokens.get(this.secretRefFor(uid, provider))
    return stored ? { ...stored } : undefined
  }
  async delete(uid: string, provider: ConnectorProvider) {
    this.tokens.delete(this.secretRefFor(uid, provider))
  }
}

export type SecretManagerRequester = {
  request<T = unknown>(opts: {
    url: string
    method?: string
    data?: unknown
    timeout?: number
  }): Promise<{ data: T }>
}

export class SecretManagerTokenStore implements TokenStore {
  private readonly project: string
  private readonly getClient: () => Promise<SecretManagerRequester>
  constructor(project: string, requester?: SecretManagerRequester) {
    this.project = project
    if (requester) {
      this.getClient = async () => requester
    } else {
      const auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' })
      this.getClient = async () => (await auth.getClient()) as unknown as SecretManagerRequester
    }
  }
  secretRefFor(uid: string, provider: ConnectorProvider) {
    return `projects/${this.project}/secrets/${connectorSecretId(uid, provider)}`
  }
  async save(uid: string, provider: ConnectorProvider, tokens: OAuthTokenSet) {
    const parsed = tokenSetSchema.parse(tokens)
    const client = await this.getClient()
    const secretName = this.secretRefFor(uid, provider)
    const payload = Buffer.from(JSON.stringify(parsed), 'utf8').toString('base64')
    await client.request({
      url: `https://secretmanager.googleapis.com/v1/${secretName}:addVersion`,
      method: 'POST',
      data: { payload: { data: payload } },
      timeout: 8000,
    })
    return secretName
  }
  async load(uid: string, provider: ConnectorProvider) {
    const client = await this.getClient()
    const secretName = this.secretRefFor(uid, provider)
    try {
      const response = await client.request<{ payload?: { data?: string } }>({
        url: `https://secretmanager.googleapis.com/v1/${secretName}/versions/latest:access`,
        timeout: 8000,
      })
      const raw = response.data?.payload?.data
      if (!raw) return undefined
      return tokenSetSchema.parse(JSON.parse(Buffer.from(raw, 'base64').toString('utf8')))
    } catch (error) {
      if (httpStatus(error) === 404 || isInactiveVersion(error)) return undefined
      throw error
    }
  }
  async delete(uid: string, provider: ConnectorProvider) {
    const client = await this.getClient()
    const versionsUrl = `https://secretmanager.googleapis.com/v1/${this.secretRefFor(uid, provider)}/versions`
    const versions: string[] = []
    let pageToken: string | undefined
    do {
      const params = new URLSearchParams({ pageSize: '100' })
      if (pageToken) params.set('pageToken', pageToken)
      try {
        const { data } = await client.request<{
          versions?: { name: string; state: string }[]; nextPageToken?: string
        }>({ url: `${versionsUrl}?${params}`, timeout: 8000 })
        pageToken = data.nextPageToken
        for (const entry of data.versions ?? []) {
          if (entry.state === 'DESTROYED') continue
          const version = entry.name.split('/').at(-1)
          if (!version || !/^[1-9]\d*$/.test(version)) throw new Error('Versión de credenciales no válida.')
          versions.push(version)
        }
      } catch (error) {
        if (httpStatus(error) === 404) return
        throw error
      }
    } while (pageToken)
    for (const version of versions) {
      await client.request({ url: `${versionsUrl}/${version}:destroy`, method: 'POST', timeout: 8000 })
    }
  }
}

function isInactiveVersion(error: unknown) {
  return httpStatus(error) === 400 &&
    (error as { response?: { data?: { error?: { status?: string } } } }).response?.data?.error?.status === 'FAILED_PRECONDITION'
}

function httpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined
  if ('status' in error && typeof error.status === 'number') return error.status
  if ('response' in error && error.response && typeof error.response === 'object' && 'status' in error.response) {
    const status = (error.response as { status?: unknown }).status
    if (typeof status === 'number') return status
  }
  return undefined
}
