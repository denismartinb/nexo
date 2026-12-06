import type { Express } from 'express'
import { browserAction } from '../browser.ts'
import { event,Problem,terminal } from '../mission.ts'
import type { ApiContext } from '../services.ts'
import { requireUserId } from '../user-context.ts'

export function registerBrowser(app: Express, context: ApiContext) {
  const { store, audit, browser, requireOwner, id, emit } = context
  app.get('/v1/browser', async (req, res) => {
    await requireOwner(req, res)
    res.json({ available: browser.available })
  })

  app.get('/v1/browser/:id/frames', async (req, res) => {
    await requireOwner(req, res)
    const key = id.parse(req.params.id)
    if (!(await store.read(key))?.browserUrl) throw new Problem(404, 'Misión sin navegador.')
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }).flushHeaders()
    const end = Date.now() + 20_000
    let seen = 0
    while (!res.destroyed && Date.now() < end) {
      try {
        const frame = await browser.snapshot(key)
        if (frame.revision !== seen) {
          if (!emit(res, 'frame', frame)) break
          seen = frame.revision
        }
        if (frame.phase === 'finished') break
      } catch (error) {
        if (!(error instanceof Problem) || ![404, 409].includes(error.status)) break
      }
      await new Promise(resolve => setTimeout(resolve, 750))
    }
    res.end()
  })

  app.post('/v1/browser/:id/action', async (req, res) => {
    await requireOwner(req, res)
    const key = id.parse(req.params.id)
    const mission = await store.read(key)
    if (!mission?.browserUrl || terminal(mission) || Date.now() - mission.createdAt >= 600_000) throw new Problem(409, 'Misión de navegador no activa.')
    const action = browserAction.parse(req.body)
    const frame = await browser.action(key, 'user', action)
    if (action.kind === 'decision') {
      const resource = key + '.' + action.id
      const user = requireUserId()
      if (action.choice === 'approve') {
        const result = frame.effect === 'enviado' ? 'sent' : 'uncertain'
        await store.change(key, current => {
          if (current) event(current, 'browser.submit.' + result, action.id, user)
          return { value: undefined, mission: current }
        })
        await audit.write('browser.submit', resource, result, user, 'nexo', user)
      }
      await audit.write('browser.decision', resource, action.choice)
    }
    res.json(frame)
  })
}
