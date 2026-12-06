import type { Express } from 'express'
import express from 'express'
import { z } from 'zod'
import { eventKey,exposedRule,ruleId,ruleInput } from '../automation-types.ts'
import { Problem } from '../mission.ts'
import type { ApiContext } from '../services.ts'
import { requireUserId } from '../user-context.ts'

export function registerAutomations(app: Express, context: ApiContext) {
  const { automations, audit, id } = context
  app.get('/v1/automations', async (_req, res) => { res.json((await automations.list()).map(exposedRule)) })

  app.get('/v1/agenda', async (_req, res) => {
    const [rules, recent, pendingEmail] = await Promise.all([automations.list(), automations.history(), automations.pendingEmail()])
    res.json({ next: rules.map(exposedRule).filter(r => r.nextAt !== null).sort((a, b) => a.nextAt! - b.nextAt!), recent, pendingEmail })
  })

  app.post('/v1/automations', async (req, res) => {
    const { rule, newKey } = await automations.save(ruleInput.parse(req.body))
    res.status(201).json({ rule: exposedRule(rule), ...(newKey ? { signingKey: newKey } : {}) })
  })

  app.post('/v1/automations/:id/edit', async (req, res) => {
    const { rule, newKey } = await automations.save(ruleInput.parse(req.body), ruleId.parse(req.params.id), true)
    res.json({ rule: exposedRule(rule), ...(newKey ? { signingKey: newKey } : {}) })
  })

  app.post('/v1/automations/:id/state', async (req, res) => {
    const { active } = z.object({ active: z.boolean() }).strict().parse(req.body)
    res.json(exposedRule(await automations.enable(ruleId.parse(req.params.id), active)))
  })

  app.post('/v1/automations/:id/delete', async (req, res) => {
    await automations.remove(ruleId.parse(req.params.id))
    res.json({ deleted: true })
  })

  app.post('/v1/agenda/:id/email', async (req, res) => {
    const { choice } = z.object({ choice: z.enum(['approve', 'reject']) }).strict().parse(req.body)
    const key = eventKey.parse(req.params.id)
    const result = await automations.resolveEmail(key, choice)
    await audit.write('email.decision', key, choice)
    if (choice === 'approve' && result.delivery) {
      await audit.write('email.delivery', key, result.delivery.state, result.userId, 'nexo', requireUserId())
    }
    res.json(result)
  })

  app.post('/hooks/v1/:id', express.raw({ type: 'application/json', limit: '16kb', inflate: false }), async (req, res) => {
    if (!Buffer.isBuffer(req.body)) throw new Problem(415, 'Se requiere application/json sin compresión.')
    await automations.webhook(ruleId.parse(req.params.id), req.get('X-Nexo-Timestamp') ?? '', req.get('X-Nexo-Event') ?? '',
      req.body, req.get('X-Nexo-Signature') ?? '')
    res.status(202).end()
  })
}
