import type { Express } from 'express'
import { browserAction } from '../browser.ts'
import { Problem,terminal } from '../mission.ts'
import type { ApiContext } from '../services.ts'
import { loginPage, wantsLogin } from '../browser-intent.ts'

export function registerBrowser(app: Express, context: ApiContext) {
  const { store, browser, fullLogin, requireOwner, id, emit } = context
  app.get('/v1/browser', async (req, res) => {
    await requireOwner(req, res)
    res.json({ available: browser.available || fullLogin.configured })
  })

  app.get('/v1/browser/:id/frames', async (req, res) => {
    await requireOwner(req, res)
    const key = id.parse(req.params.id)
    const mission = await store.read(key)
    if (!mission?.browserUrl) throw new Problem(404, 'Misión sin navegador.')
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }).flushHeaders()
    const end = Date.now() + 20_000
    let seen = 0
    while (!res.destroyed && Date.now() < end) {
      try {
        const login = wantsLogin(mission.goal)
        const full = login && fullLogin.configured
          ? await fullLogin.snapshot(key).catch(error => {
            if (!(error instanceof Problem) || ![404, 503].includes(error.status)) throw error
          }) : undefined
        const frame = full ?? await browser.snapshot(key)
        if (frame.revision !== seen) {
          if (!emit(res, 'frame', login || loginPage(frame) ? { ...frame, text: '', fields: [], forms: [] } : frame)) break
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
    if (wantsLogin(mission.goal) || mission.block?.kind === 'browser-login') {
      if (action.kind === 'decision' && fullLogin.configured && wantsLogin(mission.goal) && mission.block?.kind !== 'browser-login') {
        return res.json(await fullLogin.decide(key, action))
      }
      throw new Problem(403, 'El acceso seguro desde Nexo no está habilitado. No envíes credenciales en el chat.')
    }
    if (action.kind === 'fill' || action.kind === 'prepare') {
      const frame = await browser.snapshot(key)
      if (frame.revision !== action.revision || loginPage(frame)) throw new Problem(409, 'La página cambió o requiere acceso seguro.')
    }
    res.json(await browser.action(key, 'user', action))
  })
}
