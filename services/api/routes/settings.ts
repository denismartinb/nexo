import type { Express } from 'express'
import { z } from 'zod'
import type { ApiContext } from '../services.ts'
import { requireUserId } from '../user-context.ts'
import { onboardingInput, settingsInput } from '../user-settings.ts'

export function registerSettings(app: Express, { config, settings, accounts }: ApiContext) {
  app.get('/v1/me/settings', async (_req, res) => res.json(await settings.read()))
  app.patch('/v1/me/settings', async (req, res) => res.json(await settings.save(settingsInput.parse(req.body))))
  app.get('/v1/me', async (_req, res) => res.json(await settings.profile()))
  app.post('/v1/me/onboarding', async (req, res) => res.json(await settings.finishOnboarding(onboardingInput.parse(req.body))))
  if (!config.identityMode) return
  app.get('/v1/me/export', async (_req, res) => res.attachment('nexo-datos.json').json(await accounts.export(requireUserId())))
  app.get('/v1/me/account-status', async (_req, res) => res.json({ deleting: await accounts.isDeleted(requireUserId()) }))
  app.post('/v1/me/delete', async (req, res) => {
    z.object({ confirm: z.literal('BORRAR') }).strict().parse(req.body)
    await accounts.erase(requireUserId())
    await res.locals.eraseIdentity()
    res.json({ deleted: true })
  })
}
