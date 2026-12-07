import type { Express } from 'express'
import type { ApiContext } from '../services.ts'
import { accountInput, modelSettingsInput, settingsInput } from '../user-settings.ts'
import { Problem } from '../mission.ts'

export function registerSettings(app: Express, { settings, config, modelCatalog, requireOwner }: ApiContext) {
  app.get('/v1/me/settings', async (_req, res) => res.json(await settings.read()))
  app.patch('/v1/me/settings', async (req, res) => res.json(await settings.save(settingsInput.parse(req.body))))
  app.get('/v1/me/preferences', async (_req, res) => res.json(await settings.readAccount()))
  app.patch('/v1/me/preferences', async (req, res) => res.json(await settings.saveAccount(accountInput.parse(req.body))))
  app.get('/v1/me/model', async (_req, res) => res.json(await settings.readModel(modelCatalog.defaultModel)))
  app.patch('/v1/me/model', async (req, res) => {
    const preference = modelSettingsInput.parse(req.body)
    const vertex = (await modelCatalog.list()).models.find(model => model.id === preference.vertexModel && model.provider === 'vertex')
    if (!vertex || preference.provider === 'vertex' && !vertex.available) throw new Problem(400, 'Elige un modelo Vertex disponible.')
    if (preference.provider === 'claude') {
      await requireOwner(req, res)
      await modelCatalog.resolve('claude')
    }
    res.json(await settings.saveModel(preference))
  })
  app.get('/v1/me/budget', async (_req, res) => res.json({
    monthlyFallbackCents: Number(config.env.NEXO_CLAUDE_MONTHLY_FALLBACK_CENTS),
  }))
}
