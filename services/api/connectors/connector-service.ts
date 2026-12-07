import { randomUUID } from 'node:crypto'
import { Problem } from '../mission.ts'
import {
  connectorManifests,
  connectorProviders,
  evaluateConnectorPolicy,
  findToolManifest,
  type ConnectorProvider,
  type PolicyContext,
  type PolicyEvaluation,
} from './manifest.ts'
import {
  buildAuthorizationUrl,
  credentialsForProvider,
  exchangeCodeForTokens,
  isGoogleProvider,
  OAuthStateStore,
  redactTokenText,
  refreshAccessToken,
  revokeToken,
  type FetchLike,
  type OAuthConfigMap,
} from './oauth.ts'
import type { ConnectionRecord, ConnectionStore } from './connection-store.ts'
import type { OAuthTokenSet, TokenStore } from './token-store.ts'
import { ConnectorDoubles } from './providers/doubles.ts'
import { ConnectorMcpServer, type VerifiedApproval } from './mcp-server.ts'
import { checkConnectorScope } from './mission-tools.ts'

export type CatalogItem = {
  provider: ConnectorProvider
  displayName: string
  description: string
  status: 'connected' | 'disconnected' | 'error'
  configured: boolean
  mode: 'live' | 'double'
  accountLabel?: string
  connectedAt?: number
  grantedScopes: { scope: string; label: string }[]
  permissions: {
    read: string[]
    approvalRequired: string[]
  }
}

export type ConnectorApproval = {
  id: string
  userId: string
  provider: ConnectorProvider
  tool: string
  summary: string
  preview: Record<string, unknown>
  input: Record<string, unknown>
  state: 'pending' | 'approved' | 'rejected'
  createdAt: number
  resolvedAt?: number
  result?: unknown
}

export type ConnectorServiceOptions = {
  connections: ConnectionStore
  tokens: TokenStore
  oauth?: OAuthConfigMap
  allowDoubles?: boolean
  doubles?: ConnectorDoubles
  fetchFn?: FetchLike
  now?: () => number
}

const refreshMarginMs = 60_000

export class ConnectorService {
  private readonly connections: ConnectionStore
  private readonly tokens: TokenStore
  private readonly oauth: OAuthConfigMap
  private readonly states: OAuthStateStore
  private readonly allowDoubles: boolean
  private readonly doubles?: ConnectorDoubles
  private readonly fetchFn: FetchLike
  private readonly now: () => number
  private readonly approvals = new Map<string, ConnectorApproval>()
  readonly mcp: ConnectorMcpServer

  constructor(options: ConnectorServiceOptions) {
    this.connections = options.connections
    this.tokens = options.tokens
    this.oauth = options.oauth ?? {}
    this.allowDoubles = !!options.allowDoubles
    this.doubles = options.doubles ?? (this.allowDoubles ? new ConnectorDoubles(options.now) : undefined)
    this.fetchFn = options.fetchFn ?? fetch
    this.now = options.now ?? Date.now
    this.states = new OAuthStateStore(this.oauth.stateSecret, this.now)
    this.mcp = new ConnectorMcpServer({
      resolveAccessToken: (uid, provider) => this.resolveValidAccessToken(uid, provider),
      doubles: this.doubles,
      fetchFn: this.fetchFn,
    })
  }

  private providerMode(provider: ConnectorProvider): 'live' | 'double' | 'unconfigured' {
    if (credentialsForProvider(provider, this.oauth)) return 'live'
    return this.allowDoubles ? 'double' : 'unconfigured'
  }

  async catalog(uid: string): Promise<CatalogItem[]> {
    const records = new Map((await this.connections.list(uid)).map(r => [r.provider, r]))
    return connectorProviders.map(provider => {
      const manifest = connectorManifests[provider]
      const record = records.get(provider)
      const mode = this.providerMode(provider)
      const scopeLabels = new Map(manifest.scopes.map(s => [s.scope, s.label]))
      const grantedScopes = (record?.status === 'connected' ? record.scopes : [])
        .filter(scope => scope !== 'openid' && scope !== 'email')
        .map(scope => ({ scope, label: scopeLabels.get(scope) ?? scope }))
      return {
        provider,
        displayName: manifest.displayName,
        description: manifest.description,
        status: record?.status ?? 'disconnected',
        configured: mode !== 'unconfigured',
        mode: mode === 'live' ? 'live' : 'double',
        ...(record?.status === 'connected' && (record.accountLabel || record.accountEmail)
          ? { accountLabel: record.accountLabel ?? record.accountEmail } : {}),
        ...(record?.status === 'connected' && record.connectedAt ? { connectedAt: record.connectedAt } : {}),
        grantedScopes,
        permissions: {
          read: manifest.tools.filter(t => t.policy === 'allow').map(t => t.title),
          approvalRequired: manifest.tools.filter(t => t.policy === 'ask').map(t => t.title),
        },
      }
    })
  }

  async connectedProviders(uid: string): Promise<Set<ConnectorProvider>> {
    const records = await this.connections.list(uid)
    return new Set(records.filter(r => r.status === 'connected').map(r => r.provider))
  }

  async gmailIndexConnection(uid: string) {
    const record = await this.connections.get(uid, 'gmail')
    if (record?.status !== 'connected' || !record.accountEmail || record.connectedAt === undefined) return
    try { checkConnectorScope('gmail.search', record.scopes) } catch { return }
    return { accountEmail: record.accountEmail, connectedAt: record.connectedAt }
  }

  async startOAuth(uid: string, provider: ConnectorProvider, baseUrl: string) {
    const mode = this.providerMode(provider)
    if (mode === 'unconfigured') {
      const service = isGoogleProvider(provider) ? 'Google' : 'Slack'
      throw new Problem(503, `Las credenciales OAuth de ${service} aún no están configuradas en este entorno.`)
    }
    const creds = credentialsForProvider(provider, this.oauth)
    const redirectUri = creds?.redirectUri || `${baseUrl.replace(/\/$/, '')}/v1/connections/${provider}/callback`
    const { state, codeChallenge } = this.states.issue(uid, provider, redirectUri)

    if (mode === 'double' || !creds) {
      const callbackParams = new URLSearchParams({ code: `double-${provider}`, state })
      return {
        provider,
        mode: 'double' as const,
        state,
        authUrl: `${redirectUri}?${callbackParams}`,
      }
    }

    return {
      provider,
      mode: 'live' as const,
      state,
      authUrl: buildAuthorizationUrl(provider, creds, redirectUri, state, codeChallenge),
    }
  }

  async completeOAuth(uid: string, provider: ConnectorProvider, code: string, state: string): Promise<ConnectionRecord> {
    if (!code || !state) throw new Problem(400, 'Faltan parámetros de autorización OAuth.')
    const pending = this.states.consume(state, uid, provider)
    if (!pending) throw new Problem(403, 'El estado de autorización OAuth no es válido o ha caducado.')

    const creds = credentialsForProvider(provider, this.oauth)
    let tokens: OAuthTokenSet
    let accountEmail: string | undefined
    let accountLabel: string | undefined
    let scopes: string[]

    if (creds) {
      try {
        const exchanged = await exchangeCodeForTokens(provider, creds, code, pending.redirectUri, pending.codeVerifier, this.fetchFn, this.now)
        tokens = exchanged.tokens
        accountEmail = exchanged.accountEmail
        accountLabel = exchanged.accountLabel
        scopes = exchanged.scopes
      } catch (error) {
        const msg = error instanceof Error ? redactTokenText(error.message) : 'Error al intercambiar el código OAuth.'
        throw new Problem(502, msg)
      }
    } else if (this.allowDoubles) {
      scopes = connectorManifests[provider].scopes.map(s => s.scope)
      tokens = {
        accessToken: `double-access-${provider}-${randomUUID().slice(0, 8)}`,
        refreshToken: `double-refresh-${provider}-${randomUUID().slice(0, 8)}`,
        expiresAt: this.now() + 3_600_000,
        scope: scopes.join(' '),
      }
      accountEmail = isGoogleProvider(provider) ? 'cuenta.prueba@nexo.local' : undefined
      accountLabel = isGoogleProvider(provider) ? 'cuenta.prueba@nexo.local' : 'Espacio de prueba'
    } else {
      throw new Problem(503, 'Las credenciales OAuth no están configuradas.')
    }

    const secretRef = await this.tokens.save(uid, provider, tokens)
    const now = this.now()
    return this.connections.save({
      userId: uid,
      provider,
      status: 'connected',
      scopes,
      secretRef,
      ...(accountEmail ? { accountEmail } : {}),
      ...(accountLabel ? { accountLabel } : {}),
      connectedAt: now,
      updatedAt: now,
    })
  }

  async disconnect(uid: string, provider: ConnectorProvider) {
    const existingTokens = await this.tokens.load(uid, provider)
    if (existingTokens && credentialsForProvider(provider, this.oauth)) {
      await revokeToken(provider, existingTokens.refreshToken ?? existingTokens.accessToken, this.fetchFn)
    }
    await this.tokens.delete(uid, provider)
    await this.connections.save({
      userId: uid,
      provider,
      status: 'disconnected',
      scopes: [],
      updatedAt: this.now(),
    })
    return { provider, status: 'disconnected' as const }
  }

  async resolveValidAccessToken(uid: string, provider: ConnectorProvider): Promise<{ accessToken: string; mode: 'live' | 'double' }> {
    const record = await this.connections.get(uid, provider)
    if (!record || record.status !== 'connected') {
      throw new Problem(403, `Conecta ${connectorManifests[provider].displayName} en Ajustes antes de usar esta herramienta.`)
    }
    const stored = await this.tokens.load(uid, provider)
    if (!stored) {
      throw new Problem(403, `No se encontraron credenciales válidas para ${connectorManifests[provider].displayName}. Vuelve a conectarlo.`)
    }
    const mode = credentialsForProvider(provider, this.oauth) ? 'live' : 'double'
    if (stored.expiresAt && stored.expiresAt <= this.now() + refreshMarginMs) {
      if (!stored.refreshToken) {
        throw new Problem(401, `La sesión de ${connectorManifests[provider].displayName} ha caducado. Vuelve a conectarlo.`)
      }
      const creds = credentialsForProvider(provider, this.oauth)
      if (creds) {
        const refreshed = await refreshAccessToken(provider, creds, stored.refreshToken, this.fetchFn, this.now)
        await this.tokens.save(uid, provider, refreshed)
        return { accessToken: refreshed.accessToken, mode: 'live' }
      }
      if (this.allowDoubles) {
        const refreshed: OAuthTokenSet = {
          ...stored,
          accessToken: `double-refreshed-${provider}-${randomUUID().slice(0, 8)}`,
          expiresAt: this.now() + 3_600_000,
        }
        await this.tokens.save(uid, provider, refreshed)
        return { accessToken: refreshed.accessToken, mode: 'double' }
      }
    }
    return { accessToken: stored.accessToken, mode }
  }

  async invokeTool(
    uid: string,
    toolName: string,
    input: Record<string, unknown>,
    options: { approval?: VerifiedApproval; policyContext?: PolicyContext } = {},
  ) {
    return this.mcp.callTool(uid, toolName, input, options)
  }

  async authorizeMissionTool(uid: string, toolName: string) {
    const provider = findToolManifest(toolName)?.provider
    if (!provider) throw new Problem(404, 'Herramienta de conector desconocida.')
    const record = await this.connections.get(uid, provider)
    if (record?.status !== 'connected') {
      throw new Problem(403, `Conecta ${connectorManifests[provider].displayName} en Ajustes antes de usar esta herramienta.`)
    }
    checkConnectorScope(toolName, record.scopes)
  }

  async invokeMissionTool(uid: string, toolName: string, input: Record<string, unknown>, approval?: VerifiedApproval) {
    await this.authorizeMissionTool(uid, toolName)
    if (findToolManifest(toolName)?.tool.risk !== 'read' &&
        (!approval?.approved || approval.userId !== uid || approval.tool !== toolName)) {
      throw new Problem(403, 'Esta acción requiere tu aprobación.')
    }
    try {
      return await this.invokeTool(uid, toolName, input, { approval, policyContext: { untrustedContent: true } })
    } catch (error) {
      if (!(error instanceof Problem) || error.status < 500) throw error
      throw new Problem(502, 'No se pudo completar la operación en el conector.')
    }
  }

  requestApproval(uid: string, toolName: string, input: Record<string, unknown>, policyContext?: PolicyContext): ConnectorApproval {
    const found = findToolManifest(toolName)
    if (!found) throw new Problem(404, `Herramienta desconocida: ${toolName}`)
    const evaluation: PolicyEvaluation = evaluateConnectorPolicy(toolName, input, policyContext)
    const approval: ConnectorApproval = {
      id: randomUUID(),
      userId: uid,
      provider: found.provider,
      tool: toolName,
      summary: evaluation.summary,
      preview: evaluation.preview,
      input: structuredClone(input),
      state: 'pending',
      createdAt: this.now(),
    }
    this.approvals.set(approval.id, approval)
    return structuredClone(approval)
  }

  listApprovals(uid: string): ConnectorApproval[] {
    return [...this.approvals.values()]
      .filter(a => a.userId === uid)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(a => structuredClone(a))
  }

  async resolveApproval(
    uid: string,
    approvalId: string,
    choice: 'approve' | 'reject',
    editedInput?: Record<string, unknown>,
  ): Promise<ConnectorApproval> {
    const record = this.approvals.get(approvalId)
    if (!record || record.userId !== uid) throw new Problem(404, 'Solicitud de aprobación inexistente.')
    if (record.state !== 'pending') throw new Problem(409, 'Esta aprobación ya fue resuelta.')

    if (choice === 'reject') {
      record.state = 'rejected'
      record.resolvedAt = this.now()
      return structuredClone(record)
    }

    const finalInput = editedInput ? { ...record.input, ...editedInput } : record.input
    const evaluation = evaluateConnectorPolicy(record.tool, finalInput)
    const outcome = await this.mcp.callTool(uid, record.tool, finalInput, {
      approval: { id: record.id, userId: uid, tool: record.tool, approved: true },
    })
    record.input = structuredClone(finalInput)
    record.summary = evaluation.summary
    record.preview = evaluation.preview
    record.state = 'approved'
    record.resolvedAt = this.now()
    record.result = outcome.data
    return structuredClone(record)
  }

  async isConnected(uid: string, provider: ConnectorProvider) {
    const rec = await this.connections.get(uid, provider)
    return rec?.status === 'connected'
  }
}
