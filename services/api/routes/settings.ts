import type { Express } from 'express'
import { z } from 'zod'
import { credentialEdit, credentialId, credentialInput } from '../credential-vault.ts'
import { Problem } from '../mission.ts'
import { allowedOrigin } from '../origin.ts'
import type { ApiContext } from '../services.ts'
import { requireUserId } from '../user-context.ts'
import { accountInput, onboardingInput, settingsInput } from '../user-settings.ts'
import { photoInput } from '../profile-photo.ts'

export function canEraseIapData(config: ApiContext['config']) {
  return !config.identityMode && !config.localAccess && !!config.env.NEXO_OWNER_IAP_AUDIENCE
}

export function registerSettings(app: Express, { config, settings, accounts, usage, store, automations, modelCatalog, credentials }: ApiContext) {
  if (credentials) {
    app.use('/v1/me/credentials', (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next() })
    app.get('/v1/me/credentials', async (_req, res) => res.json(await credentials.list(requireUserId())))
    app.post('/v1/me/credentials', async (req, res) => res.status(201).json(await credentials.add(requireUserId(), credentialInput.parse(req.body))))
    app.patch('/v1/me/credentials/:id', async (req, res) => res.json(await credentials.edit(requireUserId(),
      credentialId.parse(req.params.id), credentialEdit.parse(req.body))))
    app.delete('/v1/me/credentials/:id', async (req, res) => {
      await credentials.delete(requireUserId(), credentialId.parse(req.params.id))
      res.status(204).end()
    })
  }
  app.get('/v1/me/settings', async (_req, res) => res.json(await settings.read()))
  app.get('/v1/me/avatar', async (_req, res) => res.json(await settings.avatar()))
  app.patch('/v1/me/avatar', async (req, res) => res.json(await settings.saveAvatar(photoInput.parse(req.body).photo)))
  app.patch('/v1/me/settings', async (req, res) => {
    const input = settingsInput.parse(req.body)
    if (input.vertexModel && (await modelCatalog.resolve(input.vertexModel)).provider !== 'vertex')
      throw new Problem(400, 'Selecciona un modelo Vertex.')
    if (input.provider === 'claude') await modelCatalog.resolve('claude')
    res.json(await settings.save(input))
  })
  app.get('/v1/me/preferences', async (_req, res) => res.json(await settings.readAccount()))
  app.patch('/v1/me/preferences', async (req, res) => res.json(await settings.saveAccount(accountInput.parse(req.body))))
  app.get('/v1/me/budget', async (_req, res) => res.json({
    monthlyFallbackCents: Number(config.env.NEXO_CLAUDE_MONTHLY_FALLBACK_CENTS),
  }))
  app.get('/v1/me', async (_req, res) => res.json(await settings.profile()))
  app.post('/v1/me/onboarding', async (req, res) => res.json(await settings.finishOnboarding(onboardingInput.parse(req.body))))
  const iap = canEraseIapData(config)
  if (config.identityMode || iap) app.post('/v1/me/delete', async (req, res) => {
    if (iap) {
      const origin = req.get('Origin')
      if (!origin || !allowedOrigin(origin, req.get('Host'), req.get('Sec-Fetch-Site')))
        throw new Problem(403, 'Origen no autorizado.')
      z.strictObject({}).parse(req.query)
    }
    z.object({ confirm: z.literal('BORRAR') }).strict().parse(req.body)
    await accounts.erase(requireUserId())
    if (config.identityMode) await res.locals.eraseIdentity()
    res.json({ deleted: true })
  })
  if (!config.identityMode) return
  app.get('/v1/me/usage', async (_req, res) => {
    const report = await usage.month(requireUserId())
    const routines = new Map((await automations.list()).map(rule => [rule.id, rule.title]))
    const missions = await Promise.all(report.missions.map(async item => {
      const mission = await store.read(item.id)
      return { ...item, title: mission?.goal.trim().slice(0, 120) ?? 'Encargo ' + item.id.slice(0, 8) }
    }))
    res.json({ ...report, missions, routines: report.routines.map(item => ({ ...item, title: routines.get(item.id) ?? 'Rutina eliminada' })) })
  })
  app.get('/v1/me/export', async (_req, res) => res.attachment('nexo-datos.json').json(await accounts.export(requireUserId())))
  app.get('/v1/me/account-status', async (_req, res) => res.json({ deleting: await accounts.isDeleted(requireUserId()) }))
}
