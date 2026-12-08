import { CronExpressionParser } from 'cron-parser'
import cronstrue from 'cronstrue/i18n.js'
import { z } from 'zod'
import { publicHttpsTarget } from './outbound-policy.ts'
import { routineDefaults, routineDraft, routineSource } from '../../packages/contracts/src/routine-displays.ts'

export const minute = 60_000
export const defaultTimezone = routineDefaults.timezone
export const source = routineSource
/**
 * P18 · Conexiones que la persona deja **leer** a la rutina al crearla. Las ejecuciones desatendidas no usan ninguna otra
 * y nunca escriben (enviar, publicar, borrar siguen pidiendo OK, y en una ejecución desatendida no hay a quién pedirlo).
 */
export const routineGrants = z.array(z.enum(['gmail', 'google_calendar', 'google_drive', 'slack', 'browser', 'login'])).max(6)
/**
 * P20 · `browser`: la ejecución desatendida abre `browserUrl` en el navegador aislado con la sesión guardada de la persona
 * (el perfil cifrado que deja cualquier misión normal en la que entró una vez) y solo lee. `login`: si la sesión caducó,
 * entra con la contraseña guardada en el llavero para esa web. `login` exige `browser`.
 */
export const routineBrowserUrl = z.url({ protocol: /^https$/ }).max(800).refine(value => {
  try { return !publicHttpsTarget(value).search } catch { return false }
}, 'Usa la dirección HTTPS pública de la web.')
export const routineInput = routineDraft.extend({ grants: routineGrants.optional(), browserUrl: routineBrowserUrl.optional() }).superRefine(({ timezone, trigger, grants }, ctx) => {
  if (grants?.includes('login') && !grants.includes('browser')) ctx.addIssue({ code: 'custom', path: ['grants'], message: 'Iniciar sesión necesita el navegador.' })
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
