import { z } from 'zod'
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
import { redactTokenText, type FetchLike } from './oauth.ts'
import { executeGmailTool } from './providers/gmail.ts'
import { executeGoogleCalendarTool } from './providers/google-calendar.ts'
import { executeGoogleDriveTool } from './providers/google-drive.ts'
import { executeSlackTool } from './providers/slack.ts'
import type { ConnectorDoubles } from './providers/doubles.ts'

export const MCP_PROTOCOL_VERSION = '2025-03-26'

export const jsonRpcRequestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string().min(1),
  params: z.record(z.string(), z.unknown()).optional(),
}).strict()

export type JsonRpcRequest = z.infer<typeof jsonRpcRequestSchema>
export type JsonRpcResponse = {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

export type VerifiedApproval = {
  id: string
  userId: string
  tool: string
  approved: true
}

export class ConnectorApprovalRequiredError extends Problem {
  readonly evaluation: PolicyEvaluation
  constructor(evaluation: PolicyEvaluation) {
    super(403, `Esta acción requiere tu aprobación: ${evaluation.summary}.`)
    this.evaluation = evaluation
  }
}

export type ConnectorExecutorDeps = {
  resolveAccessToken: (uid: string, provider: ConnectorProvider) => Promise<{ accessToken: string; mode: 'live' | 'double' }>
  doubles?: ConnectorDoubles
  fetchFn?: FetchLike
}

export class ConnectorMcpServer {
  private readonly deps: ConnectorExecutorDeps
  constructor(deps: ConnectorExecutorDeps) {
    this.deps = deps
  }

  listTools(connectedProviders?: Set<ConnectorProvider>) {
    const tools = []
    for (const provider of connectorProviders) {
      if (connectedProviders && !connectedProviders.has(provider)) continue
      const manifest = connectorManifests[provider]
      for (const tool of manifest.tools) {
        tools.push({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
          annotations: {
            title: tool.title,
            readOnlyHint: tool.risk === 'read',
            destructiveHint: tool.risk === 'delete' || tool.risk === 'send',
            nexoProvider: provider,
            nexoRisk: tool.risk,
            nexoPolicy: tool.policy,
          },
        })
      }
    }
    return tools
  }

  async callTool(
    uid: string,
    toolName: string,
    input: Record<string, unknown>,
    options: { approval?: VerifiedApproval; policyContext?: PolicyContext } = {},
  ) {
    const found = findToolManifest(toolName)
    if (!found) throw new Problem(404, `Herramienta de conector desconocida: ${toolName}`)
    const evaluation = evaluateConnectorPolicy(toolName, input, options.policyContext)
    if (evaluation.decision === 'deny') {
      throw new Problem(403, evaluation.summary)
    }
    if (evaluation.decision === 'ask') {
      const approval = options.approval
      if (!approval || !approval.approved || approval.userId !== uid || approval.tool !== toolName) {
        throw new ConnectorApprovalRequiredError(evaluation)
      }
    }

    const token = await this.deps.resolveAccessToken(uid, found.provider)
    let result: unknown
    try {
      if (token.mode === 'double' && this.deps.doubles) {
        result = await this.deps.doubles.execute(uid, found.provider, toolName, input)
      } else {
        result = await this.executeLive(found.provider, toolName, input, token.accessToken)
      }
    } catch (error) {
      const message = error instanceof Error ? redactTokenText(error.message) : 'Error al ejecutar el conector.'
      throw new Problem(502, message)
    }

    return {
      provider: found.provider,
      tool: toolName,
      risk: found.tool.risk,
      untrusted: found.tool.risk === 'read',
      data: result,
    }
  }

  async handleJsonRpc(
    uid: string,
    rawRequest: unknown,
    options: { connectedProviders?: Set<ConnectorProvider>; approval?: VerifiedApproval; policyContext?: PolicyContext } = {},
  ): Promise<JsonRpcResponse> {
    const parsed = jsonRpcRequestSchema.safeParse(rawRequest)
    if (!parsed.success) {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Solicitud MCP no válida.' } }
    }
    const req = parsed.data
    const id = req.id ?? null

    if (req.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          serverInfo: { name: 'nexo-connectors-mcp', version: '1.0.0' },
          capabilities: { tools: {} },
        },
      }
    }
    if (req.method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} }
    }
    if (req.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: this.listTools(options.connectedProviders) },
      }
    }
    if (req.method === 'tools/call') {
      const params = z.object({
        name: z.string().min(1),
        arguments: z.record(z.string(), z.unknown()).default({}),
      }).safeParse(req.params ?? {})
      if (!params.success) {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Parámetros de tools/call no válidos.' } }
      }
      try {
        const outcome = await this.callTool(uid, params.data.name, params.data.arguments, {
          approval: options.approval,
          policyContext: options.policyContext,
        })
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(outcome.data) }],
            isError: false,
            _meta: { provider: outcome.provider, risk: outcome.risk, untrusted: outcome.untrusted },
          },
        }
      } catch (error) {
        if (error instanceof ConnectorApprovalRequiredError) {
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32001,
              message: error.message,
              data: { requiresApproval: true, evaluation: error.evaluation },
            },
          }
        }
        const message = error instanceof Error ? redactTokenText(error.message) : 'Error en la herramienta MCP.'
        const code = error instanceof Problem && error.status === 404 ? -32601 : -32000
        return { jsonrpc: '2.0', id, error: { code, message } }
      }
    }
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Método MCP no soportado: ${req.method}` } }
  }

  private executeLive(provider: ConnectorProvider, toolName: string, input: Record<string, unknown>, accessToken: string) {
    const fetchFn = this.deps.fetchFn ?? fetch
    switch (provider) {
      case 'gmail':
        return executeGmailTool(toolName, input, accessToken, fetchFn)
      case 'google_calendar':
        return executeGoogleCalendarTool(toolName, input, accessToken, fetchFn)
      case 'google_drive':
        return executeGoogleDriveTool(toolName, input, accessToken, fetchFn)
      case 'slack':
        return executeSlackTool(toolName, input, accessToken, fetchFn)
    }
  }
}
