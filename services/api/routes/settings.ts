import type { Express } from 'express'
import type { ApiContext } from '../services.ts'
import { accountInput, settingsInput } from '../user-settings.ts'

export function registerSettings(app: Express, { settings, config }: ApiContext) {
  app.get('/v1/me/settings', async (_req, res) => res.json(await settings.read()))
  app.patch('/v1/me/settings', async (req, res) => res.json(await settings.save(settingsInput.parse(req.body))))
  app.get('/v1/me/preferences', async (_req, res) => res.json(await settings.readAccount()))
  app.patch('/v1/me/preferences', async (req, res) => res.json(await settings.saveAccount(accountInput.parse(req.body))))
  app.get('/v1/me/budget', async (_req, res) => res.json({
    monthlyFallbackCents: Number(config.env.NEXO_CLAUDE_MONTHLY_FALLBACK_CENTS),
  }))
}
