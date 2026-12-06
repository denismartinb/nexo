import type { Express } from 'express'
import { type SettingsStore, settingsInput } from '../user-settings.ts'

export function registerSettings(app: Express, settings: SettingsStore) {
  app.get('/v1/me/settings', async (_req, res) => res.json(await settings.read()))
  app.patch('/v1/me/settings', async (req, res) => res.json(await settings.save(settingsInput.parse(req.body))))
}
