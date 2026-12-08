import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import type { RoutineDisplayResult } from '@nexo/contracts'
import { cronNext, defaultTimezone, humanSchedule, type RoutineInput } from './routine-schedule.ts'

export const ruleId = z.uuid()
export const eventId = z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/)
export const eventKey = z.string().regex(/^[a-f0-9]{64}$/)
export const triggerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('schedule'), everyMinutes: z.number().int().min(1).max(10080) }).strict(),
  z.object({ kind: z.literal('webhook') }).strict(),
  z.object({
    kind: z.literal('monitor'),
    everyMinutes: z.number().int().min(1).max(10080),
    url: z.url({ protocol: /^https$/ }).max(500),
    format: z.enum(['json', 'html']),
    path: z.string().regex(/^(?:[\w-]+(?:\.[\w-]+)*)?$/).max(120),
    expected: z.string().trim().min(1).max(240),
  }).strict().refine(t => t.format === 'json' || !t.path, 'HTML no admite ruta JSON'),
])
export const actionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('mission'), goal: z.string().trim().min(1).max(900) }).strict(),
  z.object({ kind: z.literal('notice'), text: z.string().trim().min(1).max(900), email: z.email().max(254).optional() }).strict(),
])
export const ruleInput = z.object({ title: z.string().trim().min(1).max(100), trigger: triggerSchema, action: actionSchema }).strict()
export type Observation = { at: number; value: number | string | boolean }
export type WatchMetric = { value: string; badge: string; changePercent: number }
export type Rule = (z.infer<typeof ruleInput> | (RoutineInput & { action: z.infer<typeof actionSchema> })) & {
  userId: string;
  notificationEmail?: string;
  id: string; revision: number; createdAt: number; active: boolean; nextAt: number | null; signingKey?: string; matched?: boolean;
  lastRunAt?: number; lastNotice?: string; snapshot?: string; running?: { id: string; until: number; missionId?: string };
  lastDisplay?: RoutineDisplayResult;
  observations?: Observation[];
  /** P18 · Retraso fijo de esta rutina (0-4 min) para que las de la misma hora no arranquen a la vez. */
  spreadMs?: number;
  /** P18 · Por qué la pausó Nexo (no la persona); se borra al reactivarla. */
  pausedReason?: string;
}
export type Occurrence = {
  userId: string;
  id: string; ruleId: string; title: string; kind: Rule['trigger']['kind']; at: number;
  state: 'dispatching' | 'fired' | 'ignored' | 'failed'; missionId?: string; notice?: string; reason?: 'overlap' | 'daily-limit';
  delivery?: { to: string; state: 'pending' | 'rejected' | 'sending' | 'dry-run' | 'sent' | 'uncertain' };
  newResult?: true;
  metric?: WatchMetric;
}

export function exposedRule(rule: Rule) {
  const { signingKey: _key, matched: _matched, snapshot: _snapshot, running: _running, notificationEmail: _email, ...visible } = rule
  const schedule = 'instruction' in rule ? humanSchedule(rule) : rule.trigger.kind === 'schedule'
    ? `Cada ${rule.trigger.everyMinutes} min` : rule.trigger.kind === 'monitor'
      ? `Vigilar cada ${rule.trigger.everyMinutes} min` : 'Al recibir un webhook'
  return { ...visible, nextRunAt: rule.nextAt, humanSchedule: schedule }
}

export function asRoutine(rule: Rule): Rule & RoutineInput {
  if ('instruction' in rule) return rule
  const instruction = rule.action.kind === 'mission' ? rule.action.goal : rule.action.text
  const trigger = rule.trigger.kind === 'schedule' ? { kind: 'interval', everyMinutes: rule.trigger.everyMinutes } as const
    : rule.trigger.kind === 'monitor' ? { kind: 'watch', everyMinutes: rule.trigger.everyMinutes, url: rule.trigger.url } as const
      : rule.trigger
  const task = rule.trigger.kind === 'monitor'
    ? `Avisa solo si el contenido pasa a ${rule.trigger.format === 'json' ? `tener «${rule.trigger.expected}» en ${rule.trigger.path || 'la raíz'}` : `contener «${rule.trigger.expected}»`}. ${instruction}`
    : instruction
  return { ...rule, timezone: defaultTimezone, trigger, instruction: task }
}

export function scheduledAt(rule: Rule, after: number) {
  if (rule.trigger.kind === 'webhook' || rule.trigger.kind === 'event' || !rule.active) return null
  if (rule.trigger.kind === 'cron' && 'timezone' in rule) {
    // P18: con reparto, la hora de cron más el retraso propio; se busca desde `after - spread` para no saltarse la de hoy.
    const spread = rule.spreadMs ?? 0
    return cronNext(rule.trigger.expression, rule.timezone, after - spread) + spread
  }
  if (rule.trigger.kind === 'cron') return null
  const interval = rule.trigger.everyMinutes * 60_000
  const base = rule.nextAt ?? after
  return base + (Math.floor(Math.max(0, after - base) / interval) + 1) * interval
}

export function occurrenceKey(id: string, revision: number, key: string | number) {
  return createHash('sha256').update(JSON.stringify([id, revision, key])).digest('hex')
}

export function verifySignature(key: string, timestamp: string, id: string, body: Buffer, signature: string, now: number) {
  if (!/^\d{10}$/.test(timestamp) || Math.abs(now - Number(timestamp) * 1000) > 300_000
      || !eventId.safeParse(id).success || !/^sha256=[a-f0-9]{64}$/.test(signature)) return false
  const actual = createHmac('sha256', key).update(timestamp + '.' + id + '.').update(body).digest()
  return timingSafeEqual(actual, Buffer.from(signature.slice(7), 'hex'))
}

export const SPREAD_MAX_MS = 240_000
/** P18 · Retraso estable por rutina, en segundos enteros entre 0 y 4 min (el mismo en cada ejecución). */
export function spreadFor(id: string) {
  return createHash('sha256').update('spread:' + id).digest().readUInt32BE(0) % (SPREAD_MAX_MS / 1000) * 1000
}
