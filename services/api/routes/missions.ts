import type { Express } from 'express'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { awaitingDocument,event,Problem,summary } from '../mission.ts'
import { composeDesign, saveDesign } from '../design.ts'
import { missionImage } from '../mission-media.ts'
import type { ApiContext } from '../services.ts'
import { currentUser } from '../user-context.ts'
import { generatedPreviewHeaders } from '../web-policy.ts'
import { browserTarget } from '../browser-intent.ts'
import { missionInputs } from '../mission-inputs.ts'
import { presentationMime } from '../presentation.ts'

export function registerMissions(app: Express, context: ApiContext) {
  const { config, store, settings, claude, browser, modelCatalog, publicModel, engine, audit, schedule, requireOwner, id, decisionId, input, emit, selectModel } = context
  app.get('/v1/day', async (_req, res) => {
    const active = await store.active()
    const working = active.filter(mission => ['queued', 'running'].includes(mission.state)).length
    const pending = active.reduce((sum, mission) => sum + (mission.block || !['waiting', 'running'].includes(mission.state)
      ? 0 : mission.decisions.filter(decision => !decision.choice).length), 0)
    const missions = active.sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id)).slice(0, 3)
    res.set('Cache-Control', 'private, no-store').json({ working, pending, missions: missions.map(summary) })
  })
  app.get('/v1/timeline', async (req, res) => {
    const limit = z.coerce.number().int().min(1).max(50).default(30).parse(req.query.limit)
    const cursor = z.string().max(200).transform((value, context) => {
      try { return JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown }
      catch { context.addIssue({ code: 'custom', message: 'Punto de conversación no válido.' }); return z.NEVER }
    }).pipe(z.object({ at: z.number().int().nonnegative(), id })).optional().parse(req.query.before)
    const found = await store.list({ limit: limit + 1, before: cursor })
    const missions = found.slice(0, limit)
    const last = missions.at(-1)
    const nextCursor = found.length > limit && last
      ? Buffer.from(JSON.stringify({ at: last.createdAt, id: last.id })).toString('base64url') : null
    res.set('Cache-Control', 'private, no-store').json({ missions: missions.map(summary), nextCursor })
  })

  app.get('/v1/missions', async (_req, res) => {
    res.json((await store.list()).map(({ id, goal, state, createdAt, decisions, block }) => ({
      id, goal, state, createdAt, pending: !block && ['waiting', 'running'].includes(state) ? decisions.filter(d => !d.choice).length : 0,
      blocked: !!block,
    })))
  })

  app.post('/v1/missions', async (req, res) => {
    const key = z.string().min(16).max(120).parse(req.get('Idempotency-Key'))
    const config = input.parse(req.body)
    if (!config.browserUrl && !config.recipe && !config.project && !config.design && !config.attachments && browser.available) {
      config.browserUrl = browserTarget(config.goal)
    }
    const saved = await settings.read()
    const defaultModel = publicModel?.id ?? (context.scriptedMode ? 'scripted' : saved.vertexModel ?? 'claude-opus-5-5')
    const modelId = config.model ?? (config.execution?.provider === 'claude' ||
      (!config.execution && !config.browserUrl && !publicModel && saved.provider === 'claude') ? 'claude' : defaultModel)
    if (publicModel && modelId !== publicModel.id) throw new Problem(400, 'Nexo selecciona el modelo del encargo.')
    const selected = publicModel ?? await modelCatalog.resolve(modelId)
    if (config.execution && config.execution.provider !== (selected.provider === 'claude' ? 'claude' : 'gemini')) {
      throw new Problem(400, 'El modelo seleccionado no coincide con el proveedor de ejecución.')
    }
    if (config.browserUrl && selected.provider === 'claude') throw new Problem(400, 'El operador de navegador no admite Claude.')
    if (config.browserUrl) {
      await requireOwner(req, res)
      if (!browser.available) throw new Problem(503, 'Operador de navegador no configurado.')
    }
    if (selected.provider === 'claude') {
      await requireOwner(req, res)
      const status = await claude.status()
      if (!status.canSubmit || !['connected', 'quota_exhausted'].includes(status.state)) throw new Problem(409, 'Conecta Claude antes de crear la misión.')
    }
    const created = await engine.create(key, {
      ...config,
      notificationEmail: context.config.env.NEXO_NOTIFICATION_ORIGIN ? currentUser()?.email : undefined,
      preferences: (await settings.readAccount()).memory,
      model: modelId,
      execution: selected.provider === 'claude'
        ? config.execution?.provider === 'claude' ? config.execution : { provider: 'claude' }
        : { provider: 'gemini' },
    })
    const mission = await engine.rememberUserMessage(created, config.goal)
    await schedule(mission)
    res.status(202).set('Location', '/v1/missions/' + mission.id).json(summary(mission))
  })

  app.get('/v1/missions/:id', async (req, res) => {
    const mission = await store.read(id.parse(req.params.id))
    if (!mission) throw new Problem(404, 'Misión inexistente.')
    res.set('Cache-Control', 'private, no-store').json(summary(mission))
  })

  app.delete('/v1/missions/:id', async (req, res) => {
    const missionId = id.parse(req.params.id)
    await engine.erase(missionId)
    await context.purgeMission(missionId)
    res.json({ deleted: true })
  })

  app.get('/v1/missions/:id/preview', async (req, res) => {
    const key = id.parse(req.params.id), mission = await store.read(key)
    if (!mission) throw new Problem(404, 'Misión inexistente.')
    const candidates = [mission.result, ...Object.values(mission.steps).reverse().map(step => step.output)]
    const extract = (value?: string) => value?.match(/```html[ \t]*\r?\n([\s\S]*?)```/i)?.[1].trim()
    let html = candidates.map(extract).find(Boolean)
    if (!html) for (const message of [...mission.chat].reverse()) {
      if (message.role !== 'assistant') continue
      if (message.outputRef) html = extract(await engine.readOutput(key, message.outputRef.sha256))
      else if (awaitingDocument(mission)) html = extract(message.text)
      if (html) break
    }
    if (!html) throw new Problem(404, 'No hay una vista previa web en esta misión.')
    res.set(generatedPreviewHeaders).send(html)
  })

  app.get('/v1/missions/:id/media', async (req, res) => {
    const mission = await store.read(id.parse(req.params.id))
    if (!mission) throw new Problem(404, 'Misión inexistente.')
    const url = z.string().max(2048).parse(req.query.url)
    const content = [mission.result, ...Object.values(mission.steps).map(step => step.output), ...mission.chat.map(message => message.text)].join('\n')
    if (!content.includes(url)) throw new Problem(404, 'La imagen no pertenece a este resultado.')
    const image = await missionImage(url)
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" }).type(image.type).send(image.data)
  })

  app.get('/v1/missions/:id/images/:sha256', async (req, res) => {
    const missionId = id.parse(req.params.id)
    const sha256 = z.string().regex(/^[a-f0-9]{64}$/).parse(req.params.sha256)
    const image = await engine.readImage(missionId, sha256)
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" }).type(image.mimeType).send(image.data)
  })

  app.get('/v1/missions/:id/videos/:sha256', async (req, res) => {
    const missionId = id.parse(req.params.id)
    const sha256 = z.string().regex(/^[a-f0-9]{64}$/).parse(req.params.sha256)
    const video = await engine.readVideo(missionId, sha256)
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" })
      .type('video/mp4').send(video)
  })

  app.post('/v1/missions/:id/cancel', async (req, res) => {
    const key = id.parse(req.params.id)
    const mission = await engine.cancel(key)
    if (browser.full && mission.browserUrl) {
      await browser.operation(key, 'status')
        .then(frame => browser.operation(key, 'control', { kind: 'close', revision: frame.revision }))
        .catch(() => {})
    }
    res.json(summary(mission))
  })

  app.get('/v1/missions/:id/presentation/:format/:sha256', async (req, res) => {
    const format = z.enum(['pdf', 'pptx']).parse(req.params.format)
    const sha256 = z.string().regex(/^[a-f0-9]{64}$/).parse(req.params.sha256)
    const file = await engine.readPresentation(id.parse(req.params.id), format, sha256)
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' })
      .attachment('presentacion-nexo.' + format).type(presentationMime[format]).send(file)
  })

  app.get('/v1/missions/:id/outputs/:sha256', async (req, res) => {
    await requireOwner(req, res)
    const text = await engine.readOutput(id.parse(req.params.id), id.parse(req.params.sha256))
    res.set('Cache-Control', 'private, no-store').attachment('resultado.txt').type('text/plain; charset=utf-8').send(text)
  })

  app.post('/v1/missions/:id/retry', async (req, res) => {
    await requireOwner(req, res)
    const mission = await engine.retry(id.parse(req.params.id))
    await schedule(mission)
    res.json(summary(mission))
  })

  app.post(['/v1/missions/:id/chat', '/v1/missions/:id/messages'], async (req, res) => {
    const key = id.parse(req.params.id)
    const mission = await store.read(key)
    if (mission?.execution?.provider === 'claude') await requireOwner(req, res)
    const { text, attachments } = z.object({ text: z.string().trim().max(2000), attachments: missionInputs.optional() }).strict()
      .refine(value => value.text || value.attachments).parse(req.body)
    const messageKey = z.string().min(16).max(120).optional().parse(req.get('Idempotency-Key'))
    if (attachments && (mission?.browserUrl || mission?.design)) throw new Problem(409, 'Este encargo no admite adjuntos.')
    if (mission?.design && mission.state === 'completed') {
      const previous = mission.designs?.at(-1)
      const next = await composeDesign(selectModel(mission), mission, text, previous)
      const updated = await store.change(key, current => {
        if (!current?.design) throw new Problem(404, 'Diseño inexistente.')
        if (current.chat.filter(item => item.role === 'user').length >= 10) throw new Problem(409, 'Esta misión alcanzó el límite de mensajes.')
        const revision = saveDesign(current, previous?.version ?? 0, next)
        current.chat.push({ role: 'user', text }, { role: 'assistant', text: 'He guardado la versión ' + revision.version + ' del cartel.' })
        event(current, 'chat.updated')
        return { value: current, mission: current }
      })
      res.json(summary(updated))
      return
    }
    const updated = await engine.chat(key, text || 'Adjunto el documento.', attachments, messageKey)
    if (mission && awaitingDocument(mission) || updated.state === 'queued') await schedule(updated)
    res.status(req.path.endsWith('/messages') ? 202 : 200).json(summary(updated))
  })

  app.post('/v1/decisions/:id/resolve', async (req, res) => {
    const [missionId, step] = decisionId.parse(req.params.id).split('.')
    const { choice, version, fromNotification } = z.object({
      choice: z.enum(['approve', 'reject']), version: z.number().int().positive(), fromNotification: z.literal(true).optional(),
    }).strict().parse(req.body)
    const deadline = Date.now() + 15_000
    const resolve = async () => {
      for (;;) {
        try { return await engine.resolve(missionId, step, version, choice, fromNotification) }
        catch (error) {
          const remaining = deadline - Date.now()
          if (!(error instanceof Problem) || error.status !== 423 || res.destroyed || remaining <= 0) throw error
          await delay(Math.min(remaining, 1000))
          if (res.destroyed) throw error
        }
      }
    }
    const mission = await resolve()
    await schedule(mission)
    await audit.write('mission.decision', missionId + '.' + step, choice)
    if (mission.state === 'completed' || mission.state === 'failed') {
      await context.notifications.capture(mission).catch(() => console.warn(JSON.stringify({ event: 'notification.capture_failed' })))
    }
    res.json(summary(mission))
  })

  app.get('/v1/missions/:id/events', async (req, res) => {
    const missionId = id.parse(req.params.id)
    let mission = await store.read(missionId)
    if (!mission) throw new Problem(404, 'Misión inexistente.')
    let from = Math.min(mission.events.length, Math.max(0, Number(req.get('Last-Event-ID')) || 0))
    res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no', 'Cache-Control': 'private, no-store' }).flushHeaders()
    const stopAt = Date.now() + 35_000
    let heartbeatAt: number | undefined
    let initial = true
    while (!res.destroyed) {
      const changes = mission.events.filter(e => e.id > from)
      if (changes.length) {
        for (const e of changes) if (!emit(res, e.type, e, e.id)) return res.end()
        from = changes.at(-1)!.id
      }
      if (initial || changes.length || heartbeatAt !== mission.activity?.heartbeatAt) {
        initial = false
        heartbeatAt = mission.activity?.heartbeatAt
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
}
