import type { Express } from 'express'
import { z } from 'zod'
import type { ApiContext } from '../services.ts'
import { requireUserId } from '../user-context.ts'

export function registerReview(app: Express, { review, id, engine, schedule, modelCatalog }: ApiContext) {
  app.get('/v1/me/suggestions', async (_req, res) => res.json(await review.list(requireUserId())))
  app.patch('/v1/me/review', async (req, res) => {
    const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(req.body)
    res.json(await review.configure(requireUserId(), enabled))
  })
  app.post('/v1/me/suggestions/:id', async (req, res) => {
    const { choice } = z.object({ choice: z.enum(['accept', 'dismiss']) }).strict().parse(req.body)
    const suggestionId = id.parse(req.params.id)
    res.json(await review.choose(requireUserId(), suggestionId, choice, async goal => {
      const mission = await engine.create('review:' + suggestionId, { goal, model: (await modelCatalog.list()).default })
      await schedule(mission)
      return mission.id
    }))
  })
}
