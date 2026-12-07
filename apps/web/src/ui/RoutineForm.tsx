import type { Rule } from '../live-automations'
import { RoutineDialog } from './RoutineDialog'

export type RoutineInput = { title: string; instruction: string; timezone?: string; trigger: { kind: 'cron'; expression: string } }
export type EditableRoutine = Rule & { instruction?: string; timezone?: string }
export const simpleSchedule = (rule?: EditableRoutine) => rule?.trigger.kind === 'cron'
  ? /^(\d{1,2}) (\d{1,2}) \* \* ([*0-7]|1-5)$/.exec(rule.trigger.expression) : null

export function RoutineForm({ rule, busy, error, save, close }: {
  rule?: EditableRoutine; busy: boolean; error: string; save: (input: RoutineInput) => void; close: () => void;
}) {
  const schedule = simpleSchedule(rule)
  const weekday = schedule?.[3]
  const frequency = weekday === '1-5' ? 'weekdays' : weekday && weekday !== '*' ? 'weekly' : 'daily'
  return <RoutineDialog editing={!!rule} allowWeekdays busy={busy} error={error} close={close}
    initial={{ what: rule?.instruction ?? '', frequency, day: frequency === 'weekly' ? Number(weekday) % 7 : 1,
      hour: schedule ? Number(schedule[2]) : 9, minute: schedule ? Number(schedule[1]) : 0 }}
    save={({ what, frequency, day, hour, minute }) => save({
      title: what.length > 55 ? what.slice(0, 55).replace(/\s+\S*$/, '') + '…' : what,
      instruction: what, ...(rule?.timezone ? { timezone: rule.timezone } : {}),
      trigger: { kind: 'cron', expression: `${minute} ${hour} * * ${frequency === 'weekdays' ? '1-5' : frequency === 'weekly' ? day : '*'}` },
    })} />
}
