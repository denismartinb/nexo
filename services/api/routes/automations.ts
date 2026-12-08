import type { Express } from 'express'
import express from 'express'
import { z } from 'zod'
import { asRoutine,eventKey,exposedRule,ruleId,ruleInput } from '../automation-types.ts'
import { Problem, summary } from '../mission.ts'
import { allowedOrigin } from '../origin.ts'
import { routineInput } from '../routine-schedule.ts'
import { previewRoutineEdit } from '../routine-edit.ts'
import type { ApiContext } from '../services.ts'
import { currentUser,requireUserId } from '../user-context.ts'
import { documentReminders } from '../artifacts/reminders.ts'

export function registerAutomations(app: Express, context: ApiContext) {
  const { automations, audit, engine, modelCatalog, schedule, routineStates } = context
  // P17: el estado de la rutina se borra con ella (y con él, sus mediciones e informes).
  const removeRoutine = async (id: string) => {
    await automations.remove(id)
    await routineStates?.remove(requireUserId(), id)
  }
  app.get('/v1/automations', async (_req, res) => { res.json((await automations.list()).map(exposedRule)) })

  app.get('/v1/agenda', async (_req, res) => {
    const [rules, recent, pendingEmail] = await Promise.all([automations.list(), automations.history(), automations.pendingEmail()])
    const reminders = await automations.reminders(rules)
    const tasks=await documentReminders(context.artifacts)
    res.json({ next: rules.map(exposedRule).filter(r => r.nextAt !== null).sort((a, b) => a.nextAt! - b.nextAt!), recent, pendingEmail, ...reminders,reminders:[...reminders.reminders,...tasks].sort((a,b)=>b.at-a.at) })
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
    await removeRoutine(ruleId.parse(req.params.id))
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

  app.get('/v1/routines', async (_req, res) => { res.json((await automations.list()).map(rule => exposedRule(asRoutine(rule)))) })

  app.post('/v1/routines', async (req, res) => {
    if (req.body && Object.hasOwn(req.body, 'text')) {
      const { text } = z.object({ text: z.string().trim().min(1).max(2000) }).strict().parse(req.body)
      const key = z.string().min(16).max(120).parse(req.get('Idempotency-Key') ?? crypto.randomUUID())
      const mission = await engine.create('routine:' + key, { goal: text, model: (await modelCatalog.list()).default, routineRequest: true,
        notificationEmail: currentUser()?.email })
      await schedule(mission)
      res.status(202).set('Location', '/v1/missions/' + mission.id).json(summary(mission))
      return
    }
    const rule = await automations.saveRoutine(routineInput.parse(req.body))
    const signingKey = automations.webhookKey(rule)
    res.status(201).json({ ...exposedRule(rule), ...(signingKey ? { signingKey } : {}) })
  })

  app.patch('/v1/routines/:id', async (req, res) => {
    const id = ruleId.parse(req.params.id)
    const state = z.object({ active: z.boolean() }).strict().safeParse(req.body)
    const rule = state.success ? await automations.enable(id, state.data.active)
      : await automations.saveRoutine(routineInput.parse(req.body), id, 'replace')
    res.json(exposedRule(rule))
  })
  app.post('/v1/routines/:id/preview', async (req, res) => {
    const rule = await automations.read(ruleId.parse(req.params.id))
    if (!rule) throw new Problem(404, 'Rutina inexistente.')
    if (!['schedule', 'interval', 'cron'].includes(rule.trigger.kind)) throw new Problem(409, 'Esta rutina no tiene un horario periódico.')
    const { text } = z.object({ text: z.string().trim().min(1).max(2000) }).strict().parse(req.body)
    const { title, instruction, timezone, trigger } = asRoutine(rule)
    res.json(await previewRoutineEdit(context.scripted ?? context.gemini, { title, instruction, timezone, trigger }, text))
  })
  app.delete('/v1/routines/:id', async (req, res) => {
    const origin = req.get('Origin')
    if (origin && !allowedOrigin(origin, req.get('Host'), req.get('Sec-Fetch-Site'))) {
      throw new Problem(403, 'Origen no autorizado.')
    }
    await removeRoutine(ruleId.parse(req.params.id))
    res.status(204).end()
  })
  // P17: estado de la rutina (plan congelado, serie, línea base, último informe). También es su ruta de exportación.
  app.get('/v1/routines/:id/state', async (req, res) => {
    const id = ruleId.parse(req.params.id)
    if (!await automations.read(id)) throw new Problem(404, 'Rutina inexistente.')
    const state = await routineStates?.read(requireUserId(), id)
    if (!state) { res.json({ state: null }); return }
    const { closed: _closed, ...visible } = state
    res.json({ state: visible })
  })
  app.post('/v1/routines/:id/run', async (req, res) => {
    await automations.runNow(ruleId.parse(req.params.id))
    res.status(202).end()
  })
  app.get('/v1/routines/:id/runs', async (req, res) => {
    const id = ruleId.parse(req.params.id)
    if (!await automations.read(id)) throw new Problem(404, 'Rutina inexistente.')
    res.json((await automations.history()).filter(run => run.ruleId === id))
  })
  app.post('/v1/routines/:id/webhook-key', async (req, res) => {
    const rule = await automations.read(ruleId.parse(req.params.id))
    const signingKey = rule && automations.webhookKey(rule)
    if (!signingKey) throw new Problem(404, 'Webhook inexistente.')
    res.json({ signingKey })
  })

  app.post(['/hooks/v1/:id', '/hooks/:id'], express.raw({ type: 'application/json', limit: '16kb', inflate: false }), async (req, res) => {
    if (!Buffer.isBuffer(req.body)) throw new Problem(415, 'Se requiere application/json sin compresión.')
    await automations.webhook(ruleId.parse(req.params.id), req.get('X-Nexo-Timestamp') ?? '', req.get('X-Nexo-Event') ?? '',
      req.body, req.get('X-Nexo-Signature') ?? '')
    res.status(202).end()
  })
}
