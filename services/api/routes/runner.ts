import type { Artifact, UserStreamEvent } from '@nexo/contracts'
import express, { type Express } from 'express'
import { z } from 'zod'
import { Problem, summary } from '../mission.ts'
import { runnerSummary, type RunnerService } from '../runner-service.ts'
import type { F1Mission } from '../runner-store.ts'
import type { ApiContext } from '../services.ts'
import { requireUserId } from '../user-context.ts'

export const quality = z.enum(['rapida', 'equilibrada', 'maxima'])
const attachments = z.array(z.string().min(1).max(256)).max(20).default([])
const segment = z.string().regex(/^[a-zA-Z0-9_.:-]{1,256}$/).refine(value => value !== '.' && value !== '..')
const key = z.string().min(16).max(120)
const action = z.enum(['pause', 'resume', 'cancel', 'retry'])

export function registerRunner(app: Express, runner: RunnerService, { id, store, config, automations }: ApiContext) {
  const createInput = z.object({
    goal: z.string().trim().min(1).max(20_000), attachments, quality: quality.optional(), projectId: segment.optional(),
  }).strict()
  const legacy = async (uid: string, missionId: string) => {
    if (await runner.read(uid, missionId)) return
    if (await store.read(missionId)) throw new Problem(409, 'Esta misión antigua es de solo lectura.')
  }

  app.post('/v1/missions', async (req, res) => {
    const uid = requireUserId()
    const { quality: selected, ...input } = createInput.parse(req.body)
    const mission = await runner.create(uid, key.parse(req.get('Idempotency-Key')), { ...input, quality: selected ?? 'equilibrada' })
    res.status(202).location('/v1/missions/' + mission.id).json(runnerSummary(mission))
  })
  app.get('/v1/missions', async (req, res) => {
    const state = z.enum(['queued', 'running', 'waiting_user', 'paused', 'completed', 'failed', 'cancelled']).optional().parse(req.query.state)
    const uid = requireUserId()
    const cursor = z.coerce.number().int().positive().optional().parse(req.query.cursor)
    const items = await runner.store.list<F1Mission>(runner.store.missions(uid), [
      ...(state ? [{ field: 'state', op: '==' as const, value: state }] : []),
      ...(cursor ? [{ field: 'updatedAt', op: '<=' as const, value: cursor - 1 }] : []),
    ], { field: 'updatedAt', direction: 'desc', limit: 31 })
    const old = cursor ? [] : (await store.list()).filter(m => !state || m.state === state || m.state === 'waiting' && state === 'waiting_user')
    res.json({
      missions: [...items.slice(0, 30).map(runnerSummary), ...old.map(m => ({ ...summary(m), readOnly: true }))],
      nextCursor: items.length > 30 ? items[29].updatedAt : null,
    })
  })
  app.get('/v1/missions/:id', async (req, res) => {
    const missionId = id.parse(req.params.id), uid = requireUserId()
    const mission = await runner.read(uid, missionId)
    if (!mission) {
      const old = await store.read(missionId)
      if (!old) throw new Problem(404, 'Misión inexistente.')
      res.json({ ...summary(old), readOnly: true }); return
    }
    const events = await runner.store.events(uid, missionId)
    res.json({ ...mission, events })
  })
  app.get('/v1/missions/:id/events', async (req, res, next) => {
    const missionId = id.parse(req.params.id), uid = requireUserId()
    if (!await runner.read(uid, missionId)) {
      if (req.query.after === undefined && req.accepts('text/event-stream')) { next(); return }
      const old = await store.read(missionId)
      if (!old) throw new Problem(404, 'Misión inexistente.')
      const after = z.coerce.number().int().nonnegative().default(0).parse(req.query.after)
      res.json(old.events.filter(event => event.id > after).slice(0, 200)); return
    }
    const after = z.coerce.number().int().nonnegative().optional().parse(req.query.after)
    res.json(await runner.store.events(uid, missionId, after))
  })
  app.get('/v1/missions/:id/artifacts/:aid', async (req, res) => {
    const path = runner.store.mission(requireUserId(), id.parse(req.params.id))
    const artifact = await runner.store.get<Artifact>(path + '/artifacts/' + segment.parse(req.params.aid))
    if (!artifact) throw new Problem(404, 'Entregable inexistente.')
    res.json(artifact)
  })
  app.post(['/v1/missions/:id/messages', '/v1/missions/:id/chat'], async (req, res) => {
    const uid = requireUserId(), missionId = id.parse(req.params.id)
    await legacy(uid, missionId)
    const input = z.object({ text: z.string().trim().min(1).max(20_000), attachments }).strict().parse(req.body)
    res.status(202).json(await runner.message(uid, missionId, input))
  })
  app.post(['/v1/missions/:id/control', '/v1/missions/:id/cancel', '/v1/missions/:id/retry'], async (req, res) => {
    const uid = requireUserId(), missionId = id.parse(req.params.id)
    await legacy(uid, missionId)
    const alias = req.path.split('/').at(-1)
    const selected = alias === 'control' ? z.object({ action }).strict().parse(req.body).action : action.parse(alias)
    res.json(runnerSummary(await runner.control(uid, missionId, selected)))
  })
  app.get('/v1/attention', async (req, res) => {
    z.literal('open').optional().parse(req.query.state)
    res.json(await runner.attention(requireUserId()))
  })
  app.post('/v1/attention/:id/resolve', async (req, res) => {
    const input = z.object({ choice: segment, edit: z.string().max(12_000).optional(), remember: z.boolean().optional() }).strict().parse(req.body)
    res.json(await runner.resolve(requireUserId(), segment.parse(req.params.id), input))
  })
  app.get('/v1/me/policies', async (_req, res) => { res.json(await runner.store.policies(requireUserId())) })

  app.get('/v1/stream', async (req, res) => {
    const uid = requireUserId()
    const cursor = /^([a-f0-9]{64}):(\d+)$/.exec(req.get('Last-Event-ID') ?? '')
    const routinesActive = (await automations.list()).filter(item => item.active).length
    res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no', 'Cache-Control': 'private, no-store' }).flushHeaders()
    const watches = new Map<string, () => void>()
    const snapshots = new Map<string, string>()
    const send = (event: { type: string }, checkpoint?: string) => {
      if (!res.destroyed && !res.write((checkpoint ? 'id: ' + checkpoint + '\n' : '') + 'event: ' + event.type +
        '\ndata: ' + JSON.stringify(event) + '\n\n')) res.end()
    }
    const stop = () => res.end()
    let counters = ''
    let current: F1Mission[] = []
    const sendCounters = () => {
      const event: UserStreamEvent = { type: 'counters', routinesActive,
        attentionOpen: current.reduce((sum, mission) => sum + mission.attentionCount, 0),
        running: current.filter(mission => mission.state === 'running' || mission.state === 'queued').length }
      const serialized = JSON.stringify(event)
      if (serialized !== counters) { counters = serialized; send(event) }
    }
    const unsubscribe = runner.store.watchMissions(uid, missions => {
      current = missions
      const remaining = new Set(watches.keys())
      for (const mission of missions) {
        remaining.delete(mission.id)
        const item = runnerSummary(mission), serialized = JSON.stringify(item)
        if (snapshots.get(mission.id) !== serialized) {
          snapshots.set(mission.id, serialized)
          send({ type: 'mission.summary', mission: item } as UserStreamEvent)
        }
        if (!watches.has(mission.id)) watches.set(mission.id,
          runner.store.watchEvents(uid, mission.id, cursor?.[1] === mission.id ? Number(cursor[2]) : 0, events => {
            for (const event of events) send(event, mission.id + ':' + event.seq)
          }, stop))
      }
      for (const removed of remaining) { watches.get(removed)?.(); watches.delete(removed); snapshots.delete(removed) }
      sendCounters()
    }, stop)
    const heartbeat = setInterval(() => { if (!res.destroyed && !res.write(': keepalive\n\n')) stop() }, 15_000)
    res.on('close', () => {
      clearInterval(heartbeat)
      unsubscribe()
      for (const unwatch of watches.values()) unwatch()
    })
  })

  if (config.memoryMode || config.env.NEXO_ENTRYPOINT === 'callbacks') {
    app.post('/internal/runner/start', express.json({ limit: '4kb' }), async (req, res) => {
      const launch = z.object({ userId: segment, missionId: id, seq: z.number().int().positive() }).strict().parse(req.body)
      await runner.start(launch)
      res.status(204).end()
    })
    app.post('/internal/runner/heartbeat-sweep', async (_req, res) => {
      await runner.sweep()
      res.status(204).end()
    })
  }
}
