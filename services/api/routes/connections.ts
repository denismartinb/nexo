import type { Express, Request } from 'express'
import { z } from 'zod'
import { connectorProviderSchema } from '../connectors/manifest.ts'
import { Problem } from '../mission.ts'
import type { ApiContext } from '../services.ts'
import { requireUserId } from '../user-context.ts'

const resolveSchema = z.object({
  choice: z.enum(['approve', 'reject']),
  edit: z.record(z.string(), z.unknown()).optional(),
}).strict()

const requestApprovalSchema = z.object({
  tool: z.string().trim().min(1).max(100),
  input: z.record(z.string(), z.unknown()).default({}),
  untrustedContent: z.boolean().optional(),
}).strict()

function requestBaseUrl(req: Request, configuredServiceUrl?: string) {
  if (configuredServiceUrl) return configuredServiceUrl
  const proto = req.get('X-Forwarded-Proto')?.split(',')[0]?.trim() || req.protocol || 'http'
  const host = req.get('Host')
  if (!host) throw new Problem(400, 'No se pudo determinar la dirección del servicio.')
  return `${proto}://${host}`
}

export function registerConnections(app: Express, context: ApiContext) {
  const { connectors, config } = context

  app.get('/v1/connections', async (_req, res) => {
    const uid = requireUserId()
    res.json({ connections: await connectors.catalog(uid) })
  })

  app.post('/v1/connections/:provider/start', async (req, res) => {
    const uid = requireUserId()
    const parsed = connectorProviderSchema.safeParse(req.params.provider)
    if (!parsed.success) throw new Problem(404, 'Conector no reconocido.')
    const baseUrl = requestBaseUrl(req, config.env.NEXO_NOTIFICATION_ORIGIN)
    const started = await connectors.startOAuth(uid, parsed.data, baseUrl)
    res.json(started)
  })

  app.get('/v1/connections/:provider/callback', async (req, res) => {
    const uid = requireUserId()
    const parsed = connectorProviderSchema.safeParse(req.params.provider)
    if (!parsed.success) throw new Problem(404, 'Conector no reconocido.')
    const errorParam = typeof req.query.error === 'string' ? req.query.error : undefined
    if (errorParam) {
      if (req.accepts(['json', 'html']) === 'json') {
        res.status(400).json({ error: 'Autorización cancelada por el usuario.' })
        return
      }
      res.redirect(302, `/chat?ajustes=1&conexion=${encodeURIComponent(parsed.data)}&estado=cancelado`)
      return
    }
    const code = typeof req.query.code === 'string' ? req.query.code : ''
    const state = typeof req.query.state === 'string' ? req.query.state : ''
    const record = await connectors.completeOAuth(uid, parsed.data, code, state)
    if (req.get('Accept')?.includes('application/json') && !req.get('Accept')?.includes('text/html')) {
      res.json({
        connection: {
          provider: record.provider,
          status: record.status,
          scopes: record.scopes,
          ...(record.accountLabel ? { accountLabel: record.accountLabel } : {}),
          ...(record.connectedAt ? { connectedAt: record.connectedAt } : {}),
        },
      })
      return
    }
    res.redirect(302, `/chat?ajustes=1&conexion=${encodeURIComponent(parsed.data)}&estado=conectado`)
  })

  app.delete('/v1/connections/:provider', async (req, res) => {
    const uid = requireUserId()
    const parsed = connectorProviderSchema.safeParse(req.params.provider)
    if (!parsed.success) throw new Problem(404, 'Conector no reconocido.')
    res.json(await connectors.disconnect(uid, parsed.data))
  })

  app.post('/v1/connections/mcp', async (req, res) => {
    const uid = requireUserId()
    const connected = await connectors.connectedProviders(uid)
    const response = await connectors.mcp.handleJsonRpc(uid, req.body, { connectedProviders: connected })
    res.json(response)
  })

  app.get('/v1/connections/approvals', async (_req, res) => {
    const uid = requireUserId()
    res.json({ approvals: connectors.listApprovals(uid) })
  })

  app.post('/v1/connections/approvals', async (req, res) => {
    const uid = requireUserId()
    const body = requestApprovalSchema.parse(req.body)
    const approval = connectors.requestApproval(uid, body.tool, body.input, {
      untrustedContent: body.untrustedContent,
    })
    res.status(201).json({ approval })
  })

  app.post('/v1/connections/approvals/:id/resolve', async (req, res) => {
    const uid = requireUserId()
    const body = resolveSchema.parse(req.body)
    const approval = await connectors.resolveApproval(uid, String(req.params.id), body.choice, body.edit)
    res.json({ approval })
  })
}
