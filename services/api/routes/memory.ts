import type { Express } from 'express'
import { z } from 'zod'
import type { ApiContext } from '../services.ts'
import { requireUserId } from '../user-context.ts'

const input = z.object({ text: z.string().trim().min(1).max(500) }).strict()
export function registerMemory(app: Express, { memories, id }: ApiContext) {
  app.get('/v1/me/memory', async (_req, res) => res.json(await memories.list(requireUserId())))
  app.post('/v1/me/memory', async (req, res) => res.status(201).json((await memories.write(requireUserId(), input.parse(req.body).text, 'user')).entry))
  app.patch('/v1/me/memory/:id', async (req, res) => res.json((await memories.write(requireUserId(), input.parse(req.body).text, 'user', id.parse(req.params.id))).entry))
  app.delete('/v1/me/memory', async (req, res) => {
    await memories.remove(requireUserId(), id.parse(req.query.id))
    res.json({ ok: true })
  })
  app.delete('/v1/me/memory/:id', async (req, res) => {
    await memories.remove(requireUserId(), id.parse(req.params.id))
    res.json({ ok: true })
  })
}
