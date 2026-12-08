// P20 · Instalación de la GitHub App de solo lectura y sus datos (exportar y borrar).
import type { Express } from 'express'
import { z } from 'zod'
import { githubCallbackInput } from '../github.ts'
import { Problem } from '../mission.ts'
import type { ApiContext } from '../services.ts'
import { requireUserId } from '../user-context.ts'

export function registerGitHub(app: Express, { github }: ApiContext) {
  app.get('/v1/github', async (_req, res) => {
    const uid = requireUserId()
    res.set('Cache-Control', 'private, no-store').json({ configured: !!github.app, installations: await github.exportUser(uid) })
  })
  // Lleva a GitHub con el estado firmado; GitHub vuelve a /v1/github/callback.
  app.get('/v1/github/install', async (_req, res) => { res.redirect(302, github.installUrl(requireUserId())) })
  app.get('/v1/github/callback', async (req, res) => {
    const uid = requireUserId()
    const input = githubCallbackInput.safeParse(req.query)
    if (!input.success) { res.redirect(302, '/chat?ajustes=1&conexion=github&estado=cancelado'); return }
    await github.accept(uid, { installationId: input.data.installation_id, code: input.data.code, ...(input.data.state ? { state: input.data.state } : {}) })
    res.redirect(302, '/chat?ajustes=1&conexion=github&estado=conectado')
  })
  app.delete('/v1/github/:id', async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id)
    if (!id.success || !await github.remove(requireUserId(), id.data)) throw new Problem(404, 'Instalación no encontrada.')
    res.status(204).end()
  })
}
