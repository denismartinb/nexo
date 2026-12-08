// P22 · Rutas de Nexo Data en la API.
// Internas (entrada `callbacks`, IAM de Cloud Run): la pasarela pública avisa de un correo pendiente o pide clasificar;
// el programador lanza el barrido de tareas. Del dueño (web): sus apps con datos, quién entra, exportar y borrar.
// Exportar y borrar funcionan siempre (aunque la bandera se apague): son derechos sobre datos que ya existen.
import type { Express } from 'express'
import express from 'express'
import { z } from 'zod'
import { Problem } from '../mission.ts'
import type { ApiContext } from '../services.ts'
import { requireUserId } from '../user-context.ts'

const slug = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/)

export function registerAppsData(app: Express, { appsData, flags, config }: ApiContext) {
  if (!appsData) return
  if (config.memoryMode || config.env.NEXO_ENTRYPOINT === 'callbacks') {
    app.post('/internal/apps/deliver', express.json({ limit: '2kb' }), async (req, res) => {
      const input = z.strictObject({ slug, id: z.string().regex(/^[A-Za-z0-9-]{1,80}$/) }).parse(req.body)
      res.json(await appsData.deliver(input.slug, input.id))
    })
    app.post('/internal/apps/classify', express.json({ limit: '4kb' }), async (req, res) => {
      const input = z.strictObject({ slug, text: z.string().min(1).max(500) }).parse(req.body)
      res.json(await appsData.classify(input.slug, input.text))
    })
    app.post('/internal/apps/sweep', async (_req, res) => {
      const result = await appsData.data.sweep()
      console.log(JSON.stringify({ event: 'apps.sweep', ...result }))
      res.json(result)
    })
  }
  if (config.env.NEXO_ENTRYPOINT === 'callbacks') return
  app.get('/v1/apps', async (_req, res) => {
    const uid = requireUserId()
    res.json({ enabled: await flags.isOn('apps.data', uid), apps: await appsData.data.appsOf(uid) })
  })
  app.put('/v1/apps/:slug/members', async (req, res) => {
    const uid = requireUserId()
    if (!await flags.isOn('apps.data', uid)) throw new Problem(404, 'Nexo Data no está activo.')
    const { emails } = z.strictObject({ emails: z.array(z.string().max(320)).max(20) }).parse(req.body)
    res.json({ members: await appsData.data.setMembers(uid, slug.parse(req.params.slug), emails) })
  })
  app.get('/v1/apps/:slug/export', async (req, res) => {
    const name = slug.parse(req.params.slug)
    res.set('Content-Disposition', `attachment; filename="${name}-datos.json"`)
    res.json(await appsData.data.exportApp(requireUserId(), name))
  })
  app.delete('/v1/apps/:slug/data', async (req, res) => {
    await appsData.data.eraseApp(requireUserId(), slug.parse(req.params.slug))
    res.status(204).end()
  })
}
