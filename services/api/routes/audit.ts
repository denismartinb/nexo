import type { Express } from 'express'
import { z } from 'zod'
import { auditCursor, type Audit } from '../audit.ts'

const query = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  before: z.string().max(160).transform((value, context) => {
    try { return JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown }
    catch { context.addIssue({ code: 'custom', message: 'Cursor de auditoría no válido.' }); return z.NEVER }
  }).pipe(auditCursor).optional(),
}).strict()

export function registerAudit(app: Express, audit: Audit) {
  app.get('/v1/audit', async (req, res) => {
    const { limit, before } = query.parse(req.query)
    res.set('Cache-Control', 'private, no-store').json(await audit.read(limit, before))
  })
}
