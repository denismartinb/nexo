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

const label = z.string().trim().min(1).max(80)
const detail = z.string().trim().min(1).max(240)
const number = z.number()
const series = z.array(number).min(2).max(30)
const entries = z.array(detail).min(1).max(8)
const percent = number.min(0).max(100)
const metric = { value: label, delta: label.optional() }
export const routineDisplaySchemas = {
  sparkline: z.strictObject({ ...metric, series }),
  bars: z.strictObject({ ...metric, bars: z.array(z.strictObject({ label, value: number.nonnegative() })).min(1).max(14) }),
  threshold: z.strictObject({ ...metric, current: number, threshold: number, rule: detail }),
  bullets: z.strictObject({ headline: label, items: entries }),
  route: z.strictObject({ from: label, to: label, minutes: number.int().nonnegative(), detail: detail.optional() }),
  tracking: z.strictObject({ steps: entries, current: number.int().nonnegative() }).refine(value => value.current < value.steps.length),
  score: z.strictObject({ home: label, away: label, homeScore: number.int().nonnegative(), awayScore: number.int().nonnegative() }),
  diff: z.strictObject({ before: detail, after: detail }),
  mail: z.strictObject({ sender: label, subject: detail, snippet: detail.optional() }),
  ring: z.strictObject({ label, percent, value: label }),
  stack: z.strictObject({ value: label, segments: z.array(z.strictObject({ label, value: number.positive() })).min(1).max(8) }),
  availability: z.strictObject({ label, available: z.boolean(), detail: detail.optional() }),
  list: z.strictObject({ headline: label, items: entries }),
  status: z.strictObject({ state: z.enum(['ok', 'problem', 'unknown']), label, detail: detail.optional() }),
  progress: z.strictObject({ title: label, percent, detail: detail.optional() }),
}

export type RoutineDisplayData = { [D in RoutineDisplay]: z.infer<(typeof routineDisplaySchemas)[D]> }
export type RoutineDisplayResult = { [D in RoutineDisplay]: { display: D; data: RoutineDisplayData[D] } }[RoutineDisplay]

export function parseRoutineDisplay(display: RoutineDisplay, data: unknown): RoutineDisplayResult | undefined {
  const result = routineDisplaySchemas[display]?.safeParse(data)
  if (result?.success) return { display, data: result.data } as RoutineDisplayResult
}
