import type { Express } from 'express'
import { z } from 'zod'
import type { ApiContext } from '../services.ts'
import { accountInput, settingsInput } from '../user-settings.ts'
import { pushEndpoint } from '../web-push.ts'
import { Problem } from '../mission.ts'
import { notificationApproval } from '../notification-approval.ts'

export function registerSettings(app: Express, { settings, config, webPush, store }: ApiContext) {
  app.get('/v1/me/settings', async (_req, res) => res.json(await settings.read()))
  app.patch('/v1/me/settings', async (req, res) => res.json(await settings.save(settingsInput.parse(req.body))))
  app.get('/v1/me/preferences', async (_req, res) => res.json(await settings.readAccount()))
  app.patch('/v1/me/preferences', async (req, res) => res.json(await settings.saveAccount(accountInput.parse(req.body))))
  app.get('/v1/me/budget', async (_req, res) => res.json({
    monthlyFallbackCents: Number(config.env.NEXO_CLAUDE_MONTHLY_FALLBACK_CENTS),
  }))
  app.get('/v1/me/push', (_req, res) => res.json({ publicKey: webPush?.publicKey ?? null }))
  app.post('/v1/me/push', async (req, res) => {
    const { endpoint, enabled } = z.object({ endpoint: pushEndpoint, enabled: z.boolean() }).strict().parse(req.body)
    if (enabled && !webPush) throw new Problem(503, 'Los avisos con Nexo cerrado no están configurados.')
    await settings.changePush(endpoint, enabled)
    res.json({ enabled })
  })
  app.post('/v1/me/push/pending', async (req, res) => {
    const { endpoint } = z.object({ endpoint: pushEndpoint }).strict().parse(req.body)
    if (!(await settings.pushSubscriptions()).includes(endpoint)) throw new Problem(403, 'Suscripción no activa.')
    const items = (await store.active()).flatMap(mission => mission.decisions.flatMap(decision => {
      if (decision.choice || decision.expiresAt <= Date.now()) return []
      const node = mission.plan.find(plan => plan.version === decision.version)?.nodes.find(item => item.id === decision.stepId)
      if (!node?.title.trim() || !node.instruction.trim()) return []
      return [{ mission: mission.id, decision: decision.id, version: decision.version, title: node.title,
        mayApprove: !!notificationApproval(mission, decision.stepId, decision.version) }]
    }))
    res.json({ items: items.slice(0, 5) })
  })
}
