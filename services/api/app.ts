import { Firestore } from '@google-cloud/firestore'
import type { ErrorRequestHandler } from 'express'
import express from 'express'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { loadConfig,type Config } from './config.ts'
import { allowedEntrypoint,requiresWebOwner } from './entrypoint.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { registerIdentity } from './identity.ts'
import { registerArtifacts } from './artifacts/routes.ts'
import { registerArtifactLinks } from './artifacts/sharing.ts'
import { Problem } from './mission.ts'
import { allowedOrigin } from './origin.ts'
import { traceRequest } from './observability.ts'
import { ownerMiddleware } from './owner.ts'
import { registerAudit } from './routes/audit.ts'
import { registerAuth } from './routes/auth.ts'
import { registerAutomations } from './routes/automations.ts'
import { registerBrowser } from './routes/browser.ts'
import { registerCanvas } from './routes/canvas.ts'
import { registerConnections } from './routes/connections.ts'
import { registerGitHub } from './routes/github.ts'
import { registerInternal } from './routes/internal.ts'
import { registerMemory } from './routes/memory.ts'
import { registerMissions } from './routes/missions.ts'
import { registerRunner } from './routes/runner.ts'
import { registerRoute } from './routes/route.ts'
import { registerSites } from './routes/sites.ts'
import { projectsMiddleware } from './routes/projects.ts'
import { registerAppsData } from './routes/apps-data.ts'
import { isProjectError } from '../projects/backend.mjs'
import { registerModels } from './routes/models.ts'
import { registerNotifications } from './routes/notifications.ts'
import { registerReview } from './routes/review.ts'
import { registerSettings } from './routes/settings.ts'
import { registerFlags } from './routes/flags.ts'
import { registerEmail } from './routes/email.ts'
import { registerThreads } from './routes/threads.ts'
import { createServices,type ApiContext } from './services.ts'
import { legacyOwnerMigration } from './user-backfill.ts'
import { webDocumentPolicy } from './web-policy.ts'
import { photoBodyLimit } from './profile-photo.ts'

export function createApp(config: Config = loadConfig(), identity?: Parameters<typeof registerIdentity>[3] | Parameters<typeof projectsMiddleware>[1], context = createServices(config),
  createProjects?: Parameters<typeof projectsMiddleware>[1]) {
  const { project, memoryMode, localAccess, owner } = context
  const app = express()

  app.disable('x-powered-by')
  if (config.env.NEXO_COLLECTION_PREFIX === 'agente_')
    app.use((req, _res, next) => traceRequest(req.get('traceparent'), req.get('X-Cloud-Trace-Context'), next))

  const entrypoint = config.env.NEXO_ENTRYPOINT
  const projectHost = entrypoint === 'web' && config.engineMode === 'runner' && !!config.env.NEXO_PROJECT_BUILDS_BUCKET
  if(entrypoint!=='callbacks')registerArtifactLinks(app,context)

  if (config.identityMode) registerIdentity(app, config, context.accounts, typeof identity === 'function' ? undefined : identity)
  else app.use(ownerMiddleware(owner, { local: localAccess, protectAll: requiresWebOwner(entrypoint),
    ...(!memoryMode && config.env.NEXO_LEGACY_OWNER_EMAIL ? { prepare: legacyOwnerMigration(
      new Firestore({ projectId: project, databaseId: firestoreDatabaseId() }), config.env.NEXO_LEGACY_OWNER_EMAIL) } : {}),
  }))

  app.use(async (req, res, next) => {
    if (!allowedEntrypoint(entrypoint, req.path, req.method)) { res.sendStatus(404); return }
    next()
  })
  app.use((_req, res, next) => {
    if (res.locals.user) res.set('X-Nexo-User', res.locals.user.uid)
    next()
  })

  const regularBody = express.json({ limit: '16kb' })
  const missionBody = express.json({ limit: '100kb' })
  const photoBody = express.json({ limit: photoBodyLimit })
  app.use('/v1', (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    // P16: la baja del email es un formulario HTML (un botón), sin JavaScript.
    const form = req.method === 'POST' && req.path === '/email/baja' && req.is('application/x-www-form-urlencoded')
    if (['POST', 'PATCH'].includes(req.method) && !form && !req.is('application/json')) return next(new Problem(415, 'Se requiere application/json.'))
    const origin = req.get('Origin')
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) && (config.identityMode
      ? origin !== config.env.NEXO_PUBLIC_ORIGIN
      : origin && !allowedOrigin(origin, req.get('Host'), req.get('Sec-Fetch-Site')))) return next(new Problem(403, 'Origen no autorizado.'))
    next()
  })
  if (projectHost) app.use(projectsMiddleware(config.env, createProjects ?? (typeof identity === 'function' ? identity : undefined),
    context.appsData ? { data: context.appsData.data, enabled: uid => context.flags.isOn('apps.data', uid) } : undefined))
  app.use('/v1', (req, res, next) => {
    if (req.method === 'POST' && req.path === '/email/baja') return next()
    const parser = req.method === 'PATCH' && /^\/me\/avatar\/?$/i.test(req.path) ? photoBody
      : req.method === 'POST' && /^\/missions(?:\/[^/]+\/(?:messages|chat))?\/?$/i.test(req.path) ? missionBody : regularBody
    parser(req, res, next)
  })

  registerModels(app, context)
  registerArtifacts(app, context)
  registerSettings(app, context)
  registerFlags(app, context)
  registerEmail(app, context)
  registerAudit(app, context.audit)
  registerNotifications(app, context)
  registerMemory(app, context)
  registerReview(app, context)
  if (context.runner) registerRunner(app, context.runner, context)
  registerRoute(app, context.router)
  registerSites(app, config)
  registerMissions(app, context)
  if (!config.identityMode) registerThreads(app, context)
  registerAutomations(app, context)
  registerCanvas(app, context)
  registerBrowser(app, context)
  registerConnections(app, context)
  registerGitHub(app, context)
  if (!config.identityMode) registerAuth(app, context)
  registerInternal(app, context)
  registerAppsData(app, context)

  let policy: string | undefined
  app.use((_req, res, next) => {
    if (!policy) { try { policy = webDocumentPolicy(readFileSync(resolve(config.env.NEXO_WEB_DIR, 'index.html'), 'utf8'), config.identityMode) } catch {} }
    if (policy) res.set('Content-Security-Policy', projectHost
      ? policy.replace("frame-src 'self'", "frame-src 'self' " + new URL(config.env.NEXO_PREVIEW_ORIGIN!).origin) : policy)
    if (config.identityMode) res.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')
    next()
  })
  app.use(express.static(resolve(config.env.NEXO_WEB_DIR), { index: 'index.html' }))
  app.get('/{*path}', (req, res, next) => {
    if (/^\/(v1|internal|hooks|auth)(?:\/|$)/i.test(req.path) || !req.accepts('html')) { next(); return }
    res.sendFile(resolve(config.env.NEXO_WEB_DIR, 'index.html'))
  })

  const handleError: ErrorRequestHandler = (err: unknown, _req, res, next) => {
    if (res.headersSent) return next(err)
    if (err instanceof Problem) { res.status(err.status).json({ error: err.message }); return }
    // P22: Nexo Data comparte errores con proyectos (`ProjectError`): los 4xx llegan con su mensaje.
    if (isProjectError(err) && err.status >= 400 && err.status < 500) { res.status(err.status).json({ error: err.message }); return }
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
