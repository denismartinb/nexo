import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import express from 'express'
import type { ErrorRequestHandler, Response } from 'express'
import { z } from 'zod'
import { Engine } from './engine.ts'
import { Problem, stepIdPattern, summary } from './mission.ts'
import { Vertex } from './model.ts'
import { allowedOrigin } from './origin.ts'
import { FirestoreStore } from './store.ts'

const project = process.env.GOOGLE_CLOUD_PROJECT ?? 'mov-dev19'
const store = new FirestoreStore(project)
const engine = new Engine(store, new Vertex(project))
const app = express()
app.disable('x-powered-by')
const id = z.string().regex(/^[a-f0-9]{64}$/)
const decisionId = z.string().regex(new RegExp('^[a-f0-9]{64}\\.' + stepIdPattern + '$'))
const input = z.object({
  goal: z.string().trim().min(1).max(900),
  recipe: z.literal('review-brief').optional(),
  params: z.record(z.string(), z.string().trim().min(1).max(200)).optional(),
}).strict().refine(value => value.recipe || !value.params)

app.use('/v1', (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (req.method === 'POST' && !req.is('application/json')) return next(new Problem(415, 'Se requiere application/json.'))
  const origin = req.get('Origin')
  if (req.method === 'POST' && origin && !allowedOrigin(origin, req.get('Host'), req.get('Sec-Fetch-Site'))) return next(new Problem(403, 'Origen no autorizado.'))
  next()
}, express.json({ limit: '16kb' }))

app.get('/v1/health', (_req, res) => { res.json({ service: 'nexo', version: 1 }) })
app.get('/v1/missions', async (_req, res) => {
  res.json((await store.list()).map(({ id, goal, state, createdAt, decisions }) => ({
    id, goal, state, createdAt, pending: ['waiting', 'running'].includes(state) ? decisions.filter(d => !d.choice).length : 0,
  })))
})
app.post('/v1/missions', async (req, res) => {
  const key = z.string().min(16).max(120).parse(req.get('Idempotency-Key'))
  const mission = await engine.create(key, input.parse(req.body))
  res.status(202).set('Location', '/v1/missions/' + mission.id).json(summary(mission))
})
app.get('/v1/missions/:id', async (req, res) => {
  const mission = await store.read(id.parse(req.params.id))
  if (!mission) throw new Problem(404, 'Misión inexistente.')
  res.json(summary(mission))
})
app.post('/v1/missions/:id/cancel', async (req, res) => { res.json(summary(await engine.cancel(id.parse(req.params.id)))) })
app.post('/v1/missions/:id/chat', async (req, res) => {
  const { text } = z.object({ text: z.string().trim().min(1).max(900) }).strict().parse(req.body)
  res.json(summary(await engine.chat(id.parse(req.params.id), text)))
})
app.post('/v1/decisions/:id/resolve', async (req, res) => {
  const [missionId, step] = decisionId.parse(req.params.id).split('.')
  const { choice, version } = z.object({ choice: z.enum(['approve', 'reject']), version: z.number().int().positive() }).strict().parse(req.body)
  res.json(summary(await engine.resolve(missionId, step, version, choice)))
})

function emit(res: Response, type: string, data: unknown, sequence?: number) {
  return res.write((sequence === undefined ? '' : `id: ${sequence}\n`) + `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)
}

app.get('/v1/missions/:id/events', async (req, res) => {
  const missionId = id.parse(req.params.id)
  let mission = await store.read(missionId)
  if (!mission) throw new Problem(404, 'Misión inexistente.')
  let from = Math.min(mission.events.length, Math.max(0, Number(req.get('Last-Event-ID')) || 0))
  res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' }).flushHeaders()
  const stopAt = Date.now() + 35_000
  while (!res.destroyed) {
    const changes = mission.events.filter(e => e.id > from)
    if (changes.length) {
      for (const e of changes) if (!emit(res, e.type, e, e.id)) return res.end()
      from = changes.at(-1)!.id
      if (!emit(res, 'snapshot', summary(mission))) return res.end()
    } else res.write(': keepalive\n\n')
    if (Date.now() >= stopAt) break
    await delay(2500)
    if (res.destroyed) break
    const fresh = await store.read(missionId)
    if (!fresh) break
    mission = fresh
  }
  res.end()
})

app.post('/internal/tick', async (_req, res) => {
  const until = Date.now() + 65_000
  for (let pass = 0; pass < 3 && Date.now() < until; pass++) await engine.tick()
  res.status(204).end()
})

app.use(express.static(resolve(process.env.NEXO_WEB_DIR ?? 'web'), { index: 'index.html' }))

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
app.listen(Number(process.env.PORT ?? 8080))
