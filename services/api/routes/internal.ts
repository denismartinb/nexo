import type { Express } from 'express'
import express from 'express'
import { z } from 'zod'
import { eachConcurrent } from '../concurrency.ts'
import { eventId, ruleId } from '../automation-types.ts'
import { Problem } from '../mission.ts'
import type { ApiContext } from '../services.ts'

const connectorEvent = z.object({
  userId: z.string().min(1).max(256), ruleId, source: z.enum(['gmail', 'calendar']), eventId, data: z.json(),
}).strict()

export function registerInternal(app: Express, context: ApiContext) {
  const { store, automations, id, job, workAndSchedule, memories, review } = context
  app.post('/internal/automation/task', express.json({ limit: '4kb' }), async (req, res) => {
    const input = job.parse(req.body)
    if (typeof input.key !== 'number') throw new Problem(400, 'Se requiere un disparo programado.')
    await automations.process(input)
    res.status(204).end()
  })

  app.post('/internal/automation/pubsub', express.json({ limit: '160kb' }), async (req, res) => {
    const data = z.object({ message: z.object({ data: z.string().min(1) }) }).parse(req.body).message.data
    let json: unknown
    try { json = JSON.parse(Buffer.from(data, 'base64').toString('utf8')) } catch { throw new Problem(400, 'Evento no válido.') }
    const input = job.parse(json)
    if (typeof input.key !== 'string') throw new Problem(400, 'Se requiere un evento de webhook.')
    await automations.process(input)
    res.status(204).end()
  })

  app.post('/internal/routines/fire', express.json({ limit: '110kb' }), async (req, res) => {
    await automations.process(job.parse(req.body))
    res.status(204).end()
  })

  if (context.config.env.NEXO_ENTRYPOINT === 'callbacks' || context.localAccess) {
    app.post('/internal/routines/connector-event', express.json({ limit: '20kb' }), async (req, res) => {
      const input = connectorEvent.parse(req.body)
      const provider = input.source === 'gmail' ? 'gmail' : 'google_calendar'
      if (await context.connectors.isConnected(input.userId, provider)) await automations.connectorEvent(input)
      res.status(204).end()
    })
  }

  app.post('/internal/routines/sweep', async (_req, res) => {
    await Promise.all([
      automations.sweep(),
      (async () => eachConcurrent(await store.due(Date.now()), 4, workAndSchedule))(),
    ])
    res.status(204).end()
  })

  app.post('/internal/automation/tick', async (_req, res) => {
    await automations.sweep()
    res.status(204).end()
  })

  app.post('/internal/mission', express.json({ limit: '4kb' }), async (req, res) => {
    const target = z.object({ id }).strict().parse(req.body)
    await workAndSchedule(target.id)
    res.status(204).end()
  })

  app.post('/internal/notifications/sweep', async (_req, res) => {
    if (context.config.env.NEXO_NOTIFICATION_ORIGIN) await context.notifications.sweep()
    res.status(204).end()
  })

  app.post('/internal/tick', async (_req, res) => {
    await Promise.all([store.due(Date.now()).then(due => eachConcurrent(due, 4, workAndSchedule)),
      store.pendingPurges().then(ids => eachConcurrent(ids, 4, context.purgeMission)),
      memories.consolidateDue(), review.sweep(), context.runner?.sweep(),
      context.config.env.NEXO_NOTIFICATION_ORIGIN && context.notifications.sweep()])
    res.status(204).end()
  })
}
