import { createHash } from 'node:crypto'
import type { Express } from 'express'
import { z } from 'zod'
import { exposedRule, ruleId } from '../automation-types.ts'
import { Problem } from '../mission.ts'
import type { ApiContext } from '../services.ts'
import { requireUserId } from '../user-context.ts'

const weekdays = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const textInput = z.object({ text: z.string().trim().min(1).max(650) }).strict()

export function localRoutine(text: string, now: Date) {
  const when = /\b(?:cada|todos los)\s+(d[ií]as?|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bados?|domingos?)(?:\s+a las?\s+(\d{1,2})(?::(\d{2}))?(?![\d:]))?\b/i.exec(text)
  if (!when) throw new Problem(400, 'Indica si quieres el aviso a diario o un día de la semana.')
  const day = when[1].toLowerCase().replace(/^(sábados?|sabados?)$/, 'sábado').replace(/^domingos$/, 'domingo').replace(/^miercoles$/, 'miércoles')
  const weekday = weekdays.indexOf(day)
  const hour = Number(when[2] ?? 9), minute = Number(when[3] ?? 0)
  if (hour > 23 || minute > 59 || !when[2] && /\s+a las?\s/i.test(text.slice(when.index + when[0].length))) {
    throw new Problem(400, 'Indica una hora entre las 00:00 y las 23:59.')
  }
  const action = (text.slice(0, when.index) + ' ' + text.slice(when.index + when[0].length))
    .trim().replace(/^(?:(?:por favor|recu[eé]rdame|av[ií]same|que)\b[\s,:;]+)+/i, '').replace(/^[\s,:;.-]+|[\s,:;.-]+$/g, '')
  if (!action) throw new Problem(400, 'Dime qué quieres que te recuerde.')
  const next = new Date(now)
  next.setHours(hour, minute, 0, 0)
  if (weekday >= 0) next.setDate(next.getDate() + (weekday - next.getDay() + 7) % 7)
  if (next <= now) next.setDate(next.getDate() + (weekday < 0 ? 1 : 7))
  const title = action.length > 55 ? action.slice(0, 55).replace(/\s+\S*$/, '') + '…' : action
  return { title, action, next, everyMinutes: weekday < 0 ? 1440 : 10080 }
}

export function registerLocalRoutines(app: Express, { automations, localMode, localAccess }: ApiContext) {
  if (!localMode || !localAccess) return
  app.get('/v1/routines', async (_req, res) => {
    res.json((await automations.list()).filter(rule => rule.trigger.kind === 'schedule')
      .map(rule => ({ ...exposedRule(rule), editable: rule.action.kind === 'notice' })))
  })
  app.post('/v1/routines', async (req, res) => {
    const key = z.string().min(16).max(120).parse(req.get('Idempotency-Key'))
    const { text } = textInput.parse(req.body)
    const hex = createHash('sha256').update(JSON.stringify([requireUserId(), key])).digest('hex')
    const id = hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-4' + hex.slice(13, 16) + '-8' + hex.slice(17, 20) + '-' + hex.slice(20, 32)
    res.status(201).json(await save(text, id))
  })
  app.patch('/v1/routines/:id', async (req, res) => {
    const id = ruleId.parse(req.params.id)
    if (!(await automations.list()).some(rule => rule.id === id && rule.trigger.kind === 'schedule' && rule.action.kind === 'notice')) {
      throw new Problem(404, 'Rutina inexistente.')
    }
    res.json(await save(textInput.parse(req.body).text, id, true))
  })
  async function save(text: string, id: string, replace = false) {
    const { title, action, next, everyMinutes } = localRoutine(text, new Date())
    const { rule } = await automations.save({ title, trigger: { kind: 'schedule', everyMinutes },
      action: { kind: 'notice', text: action } }, id, replace, +next)
    return { ...exposedRule(rule), editable: true }
  }
}
