import type { Express } from 'express'
import { z } from 'zod'
import { previewHeaders,previewHtml } from '../canvas.ts'
import { conversationInstruction,conversationOutput } from '../conversation.ts'
import { Problem,summary } from '../mission.ts'
import { prototypeHtml } from '../prototype-artifact.ts'
import type { ApiContext } from '../services.ts'
import { runnerSummary } from '../runner-service.ts'
import { requireUserId } from '../user-context.ts'

/** P05: con `engine.runner` encendida no se usa la suscripción personal de Claude: todo va al Runner. */
const personalClaude = async (context: Pick<ApiContext, 'runner' | 'flags'>, provider: string) =>
  provider === 'claude' && !(context.runner && await context.flags.isOn('engine.runner', requireUserId()))

export function registerThreads(app: Express, context: ApiContext) {
  const { project, store, runner, createRunnerMission, threads, gemini, claude, requireOwner, id, emit, threadId, conversationProvider, threadMission } = context
  app.use('/v1/threads', async (req, res, next) => { await requireOwner(req, res); next() })

  app.get('/v1/threads', async (_req, res) => { res.json(await threads.list()) })

  app.get('/v1/threads/:id', async (req, res) => {
    const thread = await threads.read(threadId.parse(req.params.id))
    if (!thread) throw new Problem(404, 'Conversación inexistente.')
    res.json({ ...thread, active: undefined })
  })

  app.get('/v1/threads/:id/artifacts/:version/:operation', async (req, res, next) => {
    const operation = req.params.operation
    if (operation !== 'preview' && operation !== 'download') return next()
    const version = z.coerce.number().int().min(1).max(12).parse(req.params.version)
    const artifact = await threads.readArtifact(threadId.parse(req.params.id), version)
    if (!artifact) throw new Problem(404, 'Versión inexistente.')
    if (operation === 'download') res.attachment('nexo-artefacto-v' + version + '.html')
    res.set(previewHeaders).type('html').send('blocks' in artifact ? prototypeHtml(artifact) : previewHtml(artifact))
  })

  app.post('/v1/threads/:id/artifacts/restore', async (req, res) => {
    const { version } = z.object({ version: z.number().int().min(1).max(12) }).strict().parse(req.body)
    const thread = await threads.restoreArtifact(threadId.parse(req.params.id), version)
    res.json({ ...thread, active: undefined })
  })

  app.post('/v1/threads/:id/mission', async (req, res) => {
    const key = threadId.parse(req.params.id)
    const { provider, fallbackCents } = z.object({ provider: conversationProvider, fallbackCents: z.number().int().min(10).max(10000).optional() }).strict().parse(req.body)
    const thread = await threads.read(key)
    const index = thread?.messages.findLastIndex(message => message.role === 'user') ?? -1
    if (!thread || index < 0) throw new Problem(404, 'Conversación inexistente.')
    if (thread.active && thread.active.until > Date.now()) throw new Problem(409, 'Espera a que termine la respuesta.')
    const existing = thread.messages.slice(index + 1).find(message => message.missionId)?.missionId
    if (runner && !existing && !await personalClaude(context, provider)) {
      const mission = await createRunnerMission(requireUserId(), `thread:${key}:${index + 1}`, {
        goal: thread.messages[index].text, quality: 'equilibrada', attachments: [],
      })
      const updated = await threads.link(key, mission.id)
      res.json({ mission: runnerSummary(mission), thread: { ...updated, active: undefined } })
      return
    }
    if (runner && existing) {
      const current = await runner.read(requireUserId(), existing)
      if (current) { res.json({ mission: runnerSummary(current), thread: { ...thread, active: undefined } }); return }
    }
    const mission = existing ? await store.read(existing) : await threadMission(key, index + 1, thread.messages[index].text, provider, fallbackCents)
    if (!mission) throw new Problem(404, 'Misión inexistente.')
    const updated = await threads.link(key, mission.id)
    res.json({ mission: summary(mission), thread: { ...updated, active: undefined } })
  })

  app.post('/v1/threads/:id/messages', async (req, res) => {
    const key = threadId.parse(req.params.id)
    const { text, provider, fallbackCents } = z.object({
      text: z.string().trim().min(1).max(900), provider: conversationProvider, fallbackCents: z.number().int().min(10).max(10000).optional(),
    }).strict().parse(req.body)
    const { token, messages, turn } = await threads.begin(key, provider, text)
    if (runner && !await personalClaude(context, provider)) {
      try {
        const mission = await createRunnerMission(requireUserId(), `thread:${key}:${turn}`, { goal: text, quality: 'equilibrada', attachments: [] })
        await threads.finish(key, token, { role: 'assistant', text: 'Misión creada.', missionId: mission.id })
        res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' }).flushHeaders()
        emit(res, 'mission', runnerSummary(mission))
        res.end()
      } catch (error) {
        await threads.finish(key, token, { role: 'assistant', text: 'No se pudo iniciar la misión.', failed: true }).catch(() => {})
        throw error
      }
      return
    }
    res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no', 'Cache-Control': 'private, no-store' }).flushHeaders()
    const disconnect = new AbortController()
    res.on('close', () => disconnect.abort())
    if (res.destroyed) disconnect.abort()
    const signal = AbortSignal.any([disconnect.signal, AbortSignal.timeout(334_000)])
    const send = (event: string, data: unknown) => { if (!res.destroyed) emit(res, event, data) }
    const stream = conversationOutput(delta => send('delta', delta), () => send('artifact.pending', true), html => send('artifact.draft', html))
    const heartbeat = setInterval(() => { if (!res.destroyed) res.write(': keepalive\n\n') }, 8000)
    try {
      const response = provider === 'claude'
        ? { text: await claude.ask(conversationInstruction, { messages }, false, stream.push, true, signal), sources: [] }
        : await gemini.converse(conversationInstruction, messages, stream.push, signal)
      const { escalate, answer, chart, artifact, project } = stream.finish(response.text)
      if (escalate && !signal.aborted) {
        const mission = await threadMission(key, turn, text, provider, fallbackCents, project)
        await threads.finish(key, token, { role: 'assistant', text: 'Misión creada.', missionId: mission.id })
        send('mission', summary(mission))
      } else {
        if (!answer || signal.aborted) throw new Problem(502, 'No se completó la respuesta.')
        const result = { text: answer, ...(chart ? { chart } : {}), ...(response.sources.length ? { sources: response.sources } : {}) }
        const thread = await threads.finish(key, token, { role: 'assistant', ...result }, artifact)
        send('answer', thread.messages.at(-1))
      }
    } catch (error) {
      const message = error instanceof Problem ? error.message : 'No se pudo completar la respuesta.'
      await threads.finish(key, token, { role: 'assistant', text: message, failed: true }).catch(() => {})
      send('error', message)
    } finally { clearInterval(heartbeat); res.end() }
  })
}
