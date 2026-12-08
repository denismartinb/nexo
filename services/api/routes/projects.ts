import { Readable } from 'node:stream'
import type { RequestHandler } from 'express'
import { projectApplication } from '../../projects/application.mjs'
import { isRunnerUserId } from '../../claude-worker/runner-user-id.mjs'
import { isDeliverableRoute, sharedArtifactsRoute } from '../../runner/artifacts/service.ts'
import type { Config } from '../config.ts'

export function projectsMiddleware(env: Config['env'], createApplication = projectApplication,
  appData?: Parameters<typeof projectApplication>[0]['appData']): RequestHandler {
  const origin = new URL(env.NEXO_APP_ORIGIN!)
  const verified = new WeakMap<Request, { uid: string }>()
  const { handler } = createApplication({
    env, ...(appData ? { appData } : {}),
    authenticate: async request => verified.get(request),
    allowedUploadPrefix: ({ uid, missionId, artifactId }) =>
      isRunnerUserId(uid) && /^[\w-]{1,128}$/.test(missionId) && /^[\w-]{1,128}$/.test(artifactId)
        ? `users/${uid}/missions/${missionId}/project-builds/` : undefined,
  })
  return async (req, res, next) => {
    if (!/^\/v1\/projects(?:\/|$)/.test(req.path) && !isDeliverableRoute(req.path)) { next(); return }
    if (req.get('host') !== origin.host || req.originalUrl.startsWith('//')) { res.sendStatus(404); return }
    const hasBody = !['GET', 'HEAD'].includes(req.method)
    const init = {
      method: req.method,
      headers: Object.entries(req.headers).flatMap<[string, string]>(([key, value]) =>
        value === undefined ? [] : [[key, Array.isArray(value) ? value.join(', ') : value]]),
      ...(hasBody ? { body: Readable.toWeb(req) as unknown as BodyInit, duplex: 'half' } : {}),
    }
    const request = new Request(origin.origin + req.originalUrl, init)
    if (res.locals.ownerVerified && res.locals.user && req.path !== sharedArtifactsRoute) verified.set(request, res.locals.user)
    const response = await handler(request)
    if (!response) { next(); return }
    if (response.status === 404 && req.method === 'GET' && /^\/v1\/missions\/[\w-]+\/artifacts\/[\w-]+$/.test(req.path) &&
      !new URL(request.url).searchParams.has('version')) {
      await response.body?.cancel()
      next()
      return
    }
    res.status(response.status).set(Object.fromEntries(response.headers))
    if (!response.body || req.method === 'HEAD') { res.end(); return }
    const stream = Readable.from(response.body)
    res.once('close', () => stream.destroy())
    stream.on('error', next).pipe(res)
  }
}
