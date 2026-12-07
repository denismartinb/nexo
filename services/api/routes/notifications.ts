import type { Express } from 'express'
import { z } from 'zod'
import { preferenceChange, pushSubscription } from '../notifications.ts'
import type { ApiContext } from '../services.ts'
import { requireUserId } from '../user-context.ts'

export function registerNotifications(app: Express, { notifications, id }: ApiContext) {
  app.get('/v1/notifications', async (_req, res) => {
    res.json(await notifications.settings(requireUserId()))
  })
  app.post('/v1/notifications/preferences', async (req, res) => {
    const { kind, enabled } = preferenceChange.parse(req.body)
    res.json(await notifications.preference(requireUserId(), kind, enabled))
  })
  app.post('/v1/notifications/mode', async (req, res) => {
    const { mode } = z.strictObject({ mode: z.enum(['all', 'important', 'none']) }).parse(req.body)
    res.json(await notifications.mode(requireUserId(), mode))
  })
  app.post('/v1/notifications/subscriptions', async (req, res) => {
    await notifications.subscribe(requireUserId(), pushSubscription.parse(req.body))
    res.json({ ok: true })
  })
  app.post('/v1/notifications/:mission/:event/open', async (req, res) => {
    await notifications.opened(requireUserId(), id.parse(req.params.mission), z.string().regex(/^[1-9][0-9]{0,9}$/).parse(req.params.event))
    res.json({ ok: true })
  })
}
