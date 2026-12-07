import type { Rule } from '../live-automations'
import { days, RoutineDialog, routineTime } from './RoutineDialog'

export function RoutineForm({ rule, busy, error, save, close }: {
  rule?: Rule; busy: boolean; error: string; save: (text: string) => void; close: () => void;
}) {
  const next = rule?.nextAt ? new Date(rule.nextAt) : undefined
  return <RoutineDialog editing={!!rule} busy={busy} error={error} close={close}
    initial={{ what: rule?.action.kind === 'notice' ? rule.action.text : '',
      frequency: rule?.trigger.kind === 'schedule' && rule.trigger.everyMinutes === 10080 ? 'weekly' : 'daily',
      day: next?.getDay() ?? 1, hour: next?.getHours() ?? 9, minute: next?.getMinutes() ?? 0 }}
    save={({ what, frequency, day, hour, minute }) => save(`Cada ${frequency === 'weekly' ? days[day] : 'día'} a las ${routineTime(hour, minute)}, ${what}`)} />
}
