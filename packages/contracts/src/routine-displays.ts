import { z } from 'zod'

export const routineDisplays = ['sparkline', 'bars', 'threshold', 'bullets', 'route', 'tracking', 'score', 'diff', 'mail',
  'ring', 'stack', 'availability', 'list', 'status', 'progress'] as const
export type RoutineDisplay = typeof routineDisplays[number]

export const routineDefaults = { timezone: 'Europe/Madrid' }
const interval = z.number().int().min(1).max(10080)
export const routineSource = z.enum(['gmail', 'calendar'])
const scheduledTriggers = [
  z.strictObject({ kind: z.literal('cron'), expression: z.string().trim().max(100).regex(/^(?:[0-9*,/-]+\s+){4}[0-9*,/-]+$/) }),
  z.strictObject({ kind: z.literal('interval'), everyMinutes: interval }),
  z.strictObject({ kind: z.literal('watch'), everyMinutes: interval.default(15), url: z.url({ protocol: /^https$/ }).max(500) }),
] as const
export const routineDraft = z.strictObject({
  title: z.string().trim().min(1).max(100),
  instruction: z.string().trim().min(1).max(650),
  display: z.enum(routineDisplays).optional(),
  timezone: z.string().max(100).regex(/^[a-zA-Z][a-zA-Z0-9_+\/-]*$/).default(routineDefaults.timezone),
  trigger: z.discriminatedUnion('kind', [
    ...scheduledTriggers,
    z.strictObject({ kind: z.literal('webhook') }),
    z.strictObject({ kind: z.literal('event'), source: routineSource, filter: z.string().trim().min(1).max(300).optional() }),
  ]),
})
export const threadRoutineDraft = routineDraft.extend({ trigger: z.discriminatedUnion('kind', scheduledTriggers) })
