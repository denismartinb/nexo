import { CronExpressionParser } from 'cron-parser'
import cronstrue from 'cronstrue/i18n.js'
import { z } from 'zod'

export const minute = 60_000
export const defaultTimezone = 'Europe/Madrid'
const interval = z.number().int().min(1).max(10080)
export const source = z.enum(['gmail', 'calendar'])
export const routineInput = z.object({
  title: z.string().trim().min(1).max(100),
  instruction: z.string().trim().min(1).max(650),
  timezone: z.string().max(100).regex(/^[a-zA-Z][a-zA-Z0-9_+\/-]*$/).default(defaultTimezone),
  trigger: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('cron'), expression: z.string().trim().max(100).regex(/^(?:[0-9*,/-]+\s+){4}[0-9*,/-]+$/) }).strict(),
    z.object({ kind: z.literal('interval'), everyMinutes: interval }).strict(),
    z.object({ kind: z.literal('webhook') }).strict(),
    z.object({ kind: z.literal('watch'), everyMinutes: interval.default(15), url: z.url({ protocol: /^https$/ }).max(500) }).strict(),
    z.object({ kind: z.literal('event'), source, filter: z.string().trim().min(1).max(300).optional() }).strict(),
  ]),
}).strict().superRefine(({ timezone, trigger }, ctx) => {
  try { new Intl.DateTimeFormat('es', { timeZone: timezone }) }
  catch { ctx.addIssue({ code: 'custom', path: ['timezone'], message: 'Zona horaria IANA no válida.' }); return }
  if (trigger.kind !== 'cron') return
  try {
    cronNext(trigger.expression, timezone, Date.now())
    humanCron(trigger.expression)
  } catch { ctx.addIssue({ code: 'custom', path: ['trigger', 'expression'], message: 'Cron no válido.' }) }
})
export type RoutineInput = z.infer<typeof routineInput>

export function cronNext(expression: string, timezone: string, after: number) {
  return CronExpressionParser.parse(expression, { tz: timezone, currentDate: after }).next().getTime()
}

function humanCron(expression: string) {
  return cronstrue.toString(expression, { locale: 'es', use24HourTimeFormat: true, verbose: false }).replace(/\b0(\d:)/g, '$1')
}

export function humanSchedule({ trigger, timezone }: RoutineInput) {
  switch (trigger.kind) {
    case 'cron': {
      const [, , day, month, weekday] = trigger.expression.split(/\s+/)
      const clock = trigger.expression.match(/^(\d+)\s+(\d+)\s+/)
      const days = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados', 'domingos']
      const time = clock ? `${Number(clock[2])}:${clock[1].padStart(2, '0')}` : undefined
      const daily = day === '*' && month === '*' && time
      const text = daily && weekday === '*' ? `Todos los días a las ${time}`
        : daily && /^[0-7]$/.test(weekday) ? `Todos los ${days[Number(weekday)]} a las ${time}`
        : humanCron(trigger.expression)
      return `${text} (${timezone === defaultTimezone ? 'Madrid' : timezone})`
    }
    case 'interval': return `Cada ${trigger.everyMinutes} min`
    case 'watch': return `Vigilar cada ${trigger.everyMinutes} min`
    case 'webhook': return 'Al recibir un webhook'
    case 'event': return trigger.source === 'gmail' ? 'Al recibir un evento de Gmail' : 'Al recibir un evento de Calendar'
  }
}
