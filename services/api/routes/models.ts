import type { Express } from 'express'
import { Problem } from '../mission.ts'
import { modelCatalogRoute } from '../models-route.ts'
import type { ApiContext } from '../services.ts'
import { canEraseIapData } from './settings.ts'

export function registerModels(app: Express, context: ApiContext) {
  const { localAccess, modelCatalog, modelAvailability, publicModel, requireOwner } = context
  app.get('/v1/health', async (req, res) => {
    const assertion = req.get('X-Goog-IAP-JWT-Assertion')
    let ownerAccess = res.locals.ownerVerified === true
    if (!ownerAccess && assertion && !publicModel) {
      try { await requireOwner(req, res); ownerAccess = true } catch (error) { if (!(error instanceof Problem) || error.status !== 403) throw error }
    }
    res.json({ service: 'nexo', version: 1, ownerAccess: ownerAccess || localAccess, user: res.locals.user,
      ...(publicModel ? { identity: true } : {}), ...(ownerAccess && canEraseIapData(context.config) ? { canEraseIapData: true } : {}) })
  })
  // P04: qué modelos del equipo responden en este entorno y por qué no los demás (quota = sin cuota, off = sin activar).
  const owner = (res: { locals: Record<string, unknown> }) => {
    if (!localAccess && res.locals.ownerVerified !== true) throw new Problem(403, 'Solo el dueño puede ver la disponibilidad de modelos.')
  }
  app.get('/v1/models/available', async (_req, res) => { owner(res); res.set('Cache-Control', 'no-store').json(await modelAvailability.snapshot()) })
  app.post('/v1/models/probe', async (_req, res) => {
    owner(res); await modelAvailability.refresh(); res.json(await modelAvailability.snapshot())
  })
  app.get('/v1/models', publicModel
    ? (_req, res) => res.json({ default: publicModel.id, models: [publicModel] })
    : modelCatalogRoute(modelCatalog, requireOwner))
}
