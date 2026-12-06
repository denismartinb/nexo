import { Firestore } from '@google-cloud/firestore'
import type { ErrorRequestHandler } from 'express'
import express from 'express'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { loadConfig,type Config } from './config.ts'
import { allowedEntrypoint,requiresWebOwner } from './entrypoint.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { Problem } from './mission.ts'
import { allowedOrigin } from './origin.ts'
import { ownerMiddleware } from './owner.ts'
import { registerAuth } from './routes/auth.ts'
import { registerAutomations } from './routes/automations.ts'
import { registerBrowser } from './routes/browser.ts'
import { registerCanvas } from './routes/canvas.ts'
import { registerInternal } from './routes/internal.ts'
import { registerMissions } from './routes/missions.ts'
import { registerRunner } from './routes/runner.ts'
import { anonymousProjectRequest, projectsMiddleware } from './routes/projects.ts'
import { registerModels } from './routes/models.ts'
import { registerSettings } from './routes/settings.ts'
import { registerThreads } from './routes/threads.ts'
import { createServices } from './services.ts'
import { legacyOwnerMigration } from './user-backfill.ts'
import { webDocumentPolicy } from './web-policy.ts'

export function createApp(config: Config = loadConfig(), createProjects?: Parameters<typeof projectsMiddleware>[1]) {
  const context = createServices(config)
  const { project, memoryMode, localAccess, owner } = context
  const app = express()

  app.disable('x-powered-by')

  const entrypoint = config.env.NEXO_ENTRYPOINT
  const projectHost = entrypoint === 'web' && config.engineMode === 'runner' && !!config.env.NEXO_PROJECT_BUILDS_BUCKET

  const verifyOwner = ownerMiddleware(owner, { local: localAccess, protectAll: requiresWebOwner(entrypoint),
    ...(!memoryMode && config.env.NEXO_LEGACY_OWNER_EMAIL ? { prepare: legacyOwnerMigration(
      new Firestore({ projectId: project, databaseId: firestoreDatabaseId() }), config.env.NEXO_LEGACY_OWNER_EMAIL) } : {}),
  })
  app.use((req, res, next) => projectHost && anonymousProjectRequest(req.method, req.path)
    ? next() : verifyOwner(req, res, next))

  app.use(async (req, res, next) => {
    if (!allowedEntrypoint(entrypoint, req.path)) { res.sendStatus(404); return }
    next()
  })
  app.use((_req, res, next) => {
    if (res.locals.user) res.set('X-Nexo-User', res.locals.user.uid)
    next()
  })

  if (projectHost) app.use(projectsMiddleware(config.env, createProjects))

  app.use('/v1', (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (['POST', 'PATCH'].includes(req.method) && !req.is('application/json')) return next(new Problem(415, 'Se requiere application/json.'))
    const origin = req.get('Origin')
    if (['POST', 'PATCH'].includes(req.method) && origin && !allowedOrigin(origin, req.get('Host'), req.get('Sec-Fetch-Site'))) return next(new Problem(403, 'Origen no autorizado.'))
    next()
  }, express.json({ limit: '16kb' }))

  registerModels(app, context)
  registerSettings(app, context.settings)
  if (context.runner) registerRunner(app, context.runner, context)
  registerMissions(app, context)
  registerThreads(app, context)
  registerAutomations(app, context)
  registerCanvas(app, context)
  registerBrowser(app, context)
  registerAuth(app, context)
  registerInternal(app, context)

  let policy: string | undefined
  app.use((_req, res, next) => {
    if (!policy) { try { policy = webDocumentPolicy(readFileSync(resolve(config.env.NEXO_WEB_DIR, 'index.html'), 'utf8')) } catch {} }
    if (policy) res.set('Content-Security-Policy', projectHost
      ? policy.replace("frame-src 'self'", "frame-src 'self' " + new URL(config.env.NEXO_PREVIEW_ORIGIN!).origin) : policy)
    next()
  })
  app.use(express.static(resolve(config.env.NEXO_WEB_DIR), { index: 'index.html' }))
  app.get('/{*path}', (req, res, next) => {
    if (/^\/(v1|internal|hooks)(?:\/|$)/i.test(req.path) || !req.accepts('html')) { next(); return }
    res.sendFile(resolve(config.env.NEXO_WEB_DIR, 'index.html'))
  })

  const handleError: ErrorRequestHandler = (err: unknown, _req, res, next) => {
    if (res.headersSent) return next(err)
    if (err instanceof Problem) { res.status(err.status).json({ error: err.message }); return }
    if (err instanceof z.ZodError || (err instanceof SyntaxError && 'status' in err)) {
      res.status(400).json({ error: 'Solicitud no válida.' }); return
    }
    if (err instanceof Error && 'status' in err && err.status === 413) { res.status(413).json({ error: 'Solicitud demasiado grande.' }); return }
    const code = err instanceof Error && 'code' in err && typeof err.code === 'number' ? err.code : undefined
    console.error(JSON.stringify({ message: 'Error en la operación API.', ...(code !== undefined ? { upstreamCode: code } : {}) }))
    if (code !== undefined && [4, 10, 14].includes(code)) { res.status(503).set('Retry-After', '2').json({ error: 'Servicio temporalmente no disponible.' }); return }
    res.status(500).json({ error: 'La operación no se pudo completar.' })
  }

  app.use(handleError)
  return app
}
