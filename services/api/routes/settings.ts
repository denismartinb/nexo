import type { Express } from 'express'
import type { Config } from '../config.ts'
import { onboardingInput, SettingsStore, settingsInput } from '../user-settings.ts'

export function registerSettings(app: Express, config: Config) {
  const settings = new SettingsStore(config)
  app.get('/v1/me/settings', async (_req, res) => res.json(await settings.read()))
  app.patch('/v1/me/settings', async (req, res) => res.json(await settings.save(settingsInput.parse(req.body))))
  app.get('/v1/me', async (_req, res) => res.json(await settings.profile()))
  app.post('/v1/me/onboarding', async (req, res) => res.json(await settings.finishOnboarding(onboardingInput.parse(req.body))))
}
