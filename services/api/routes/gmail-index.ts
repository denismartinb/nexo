import express, { type Express } from 'express'
import { z } from 'zod'
import { gmailHistoryId } from '../connectors/gmail-index.ts'
import type { gmailIndexRuntime } from '../connectors/gmail-index-runtime.ts'
import { requireUserId } from '../user-context.ts'

const signal = z.object({ emailAddress: z.email(), historyId: z.union([gmailHistoryId, z.number().positive()]) })
const pushEnvelope = z.object({
  subscription: z.string(), message: z.object({ messageId: z.string().min(1).max(128), data: z.string().max(4096) }),
})

type Runtime = NonNullable<ReturnType<typeof gmailIndexRuntime>>
type Routes = Pick<Runtime, 'subscription' | 'query' | 'authenticate' | 'enqueue'> & {
  index: Pick<Runtime['index'], 'matches' | 'sync'>
}

export function registerGmailIndex(app: Express, runtime: Routes | undefined) {
  if (!runtime) return
  app.get('/v1/connections/gmail/important-index', async (_req, res) => {
    res.json(await runtime.query(requireUserId()))
  })

  app.post('/internal/gmail-index/push', async (req, _res, next) => {
    await runtime.authenticate('push', req.get('Authorization'))
    next()
  }, express.json({ limit: '8kb' }), async (req, res) => {
    const envelope = pushEnvelope.safeParse(req.body)
    if (envelope.success && envelope.data.subscription === runtime.subscription) {
      const { message } = envelope.data
      const decoded = (() => {
        try { return signal.safeParse(JSON.parse(Buffer.from(message.data, 'base64').toString('utf8'))) }
        catch { return undefined }
      })()
      if (decoded?.success && await runtime.index.matches(decoded.data.emailAddress)) await runtime.enqueue('push:' + message.messageId)
    }
    res.status(204).end()
  })

  app.post('/internal/gmail-index/tick', async (req, res) => {
    await runtime.authenticate('scheduler', req.get('Authorization'))
    await runtime.enqueue('tick:' + Math.floor(Date.now() / 60_000))
    res.status(204).end()
  })

  app.post('/internal/gmail-index/sync', async (req, res) => {
    await runtime.authenticate('task', req.get('Authorization'))
    await runtime.index.sync()
    res.status(204).end()
  })
}
