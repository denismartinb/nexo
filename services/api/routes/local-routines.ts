import { createHash } from 'node:crypto'
import type { Express } from 'express'
import { z } from 'zod'
import { exposedRule } from '../automation-types.ts'
import { Problem } from '../mission.ts'
import type { ApiContext } from '../services.ts'
import { requireUserId } from '../user-context.ts'

export function registerLocalRoutines(app: Express, { automations, localMode, localAccess }: ApiContext) {
  if (!localMode || !localAccess) return
  app.get('/v1/routines', async (_req, res) => {
    res.json((await automations.list()).filter(rule => rule.trigger.kind === 'schedule').map(exposedRule))
  })
  app.post('/v1/routines', async (req, res) => {
    const key = z.string().min(16).max(120).parse(req.get('Idempotency-Key'))
    const { text } = z.object({ text: z.string().trim().min(1).max(650) }).strict().parse(req.body)
    const daily = /(?:cada d[ií]a|todos los d[ií]as)(?:\s+a las?\s+(\d{1,2})(?::(\d{2}))?)?\b/i.exec(text)
    if (!daily) throw new Problem(400, 'Para crear una rutina en esta sesión, dime qué quieres hacer todos los días.')
    let firstRun: number | undefined
    if (daily[1]) {
      const hour = Number(daily[1]), minute = Number(daily[2] ?? 0)
      if (hour > 23 || minute > 59) throw new Problem(400, 'Indica una hora entre las 00:00 y las 23:59.')
      const now = new Date(), next = new Date(now)
      next.setHours(hour, minute, 0, 0)
      if (next <= now) next.setDate(next.getDate() + 1)
      firstRun = +next
    }
    const hex = createHash('sha256').update(JSON.stringify([requireUserId(), key])).digest('hex')
    const id = hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-4' + hex.slice(13, 16) + '-8' + hex.slice(17, 20) + '-' + hex.slice(20, 32)
    const { rule } = await automations.save({ title: text.slice(0, 100), trigger: { kind: 'schedule', everyMinutes: 1440 },
      action: { kind: 'notice', text } }, id, false, firstRun)
    res.status(201).json(exposedRule(rule))
  })
}
