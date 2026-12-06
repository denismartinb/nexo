
import type { Express } from 'express'
import type { ApiContext } from '../services.ts'

export function registerAuth(app: Express, context: ApiContext) {
  const { claude, modelCatalog, requireOwner } = context
  app.use('/v1/claude', async (req, res, next) => {
    await requireOwner(req, res)
    next()
  })

  app.get('/internal/claude/health', async (_req, res) => {
    const status = await claude.status()
    res.status(status.available ? 204 : 503).end()
  })

  app.get('/v1/claude', async (_req, res) => { res.json(await claude.status()) })

  app.post('/v1/claude/start', async (_req, res) => { const status = await claude.start(); modelCatalog.invalidate(); res.json(status) })

  app.post('/v1/claude/disconnect', async (_req, res) => { const status = await claude.disconnect(); modelCatalog.invalidate(); res.json(status) })

  app.post('/v1/claude/code', async (req, res) => {
    const data = req.body
    req.body = undefined
    await claude.submit(data)
    modelCatalog.invalidate()
    res.status(202).json({ state: 'connecting' })
  })
}
