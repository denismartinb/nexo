import type { Express } from 'express'
import { Problem } from '../mission.ts'
import { modelCatalogRoute } from '../models-route.ts'
import type { ApiContext } from '../services.ts'
import { canEraseIapData } from './settings.ts'

export function registerModels(app: Express, context: ApiContext) {
  const { localAccess, modelCatalog, publicModel, requireOwner } = context
  app.get('/v1/health', async (req, res) => {
    const assertion = req.get('X-Goog-IAP-JWT-Assertion')
    let ownerAccess = res.locals.ownerVerified === true
    if (!ownerAccess && assertion && !publicModel) {
      try { await requireOwner(req, res); ownerAccess = true } catch (error) { if (!(error instanceof Problem) || error.status !== 403) throw error }
    }
    res.json({ service: 'nexo', version: 1, ownerAccess: ownerAccess || localAccess, user: res.locals.user,
      ...(publicModel ? { identity: true } : {}), ...(ownerAccess && canEraseIapData(context.config) ? { canEraseIapData: true } : {}) })
  })
  app.get('/v1/models', publicModel
    ? (_req, res) => res.json({ default: publicModel.id, models: [publicModel] })
    : modelCatalogRoute(modelCatalog, requireOwner))
}
