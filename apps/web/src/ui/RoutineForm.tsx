import { useState } from 'react'
import type { Rule, RoutineGrant } from '../live-automations'
import { RoutineGrants } from './RoutineGrants'
import { post } from '../client'
import { RoutineDialog } from './RoutineDialog'
import { RoutineNaturalEdit } from './RoutineNaturalEdit'
import { WatchRoutineForm } from './WatchRoutineForm'

export type RoutineInput = { title: string; instruction: string; timezone?: string; grants?: RoutineGrant[]; browserUrl?: string; trigger: { kind: 'cron'; expression: string } | { kind: 'interval'; everyMinutes: number } |
  { kind: 'watch'; everyMinutes: number; url: string } }
export type EditableRoutine = Rule & { instruction?: string; timezone?: string }
export const simpleSchedule = (rule?: EditableRoutine) => rule?.trigger.kind === 'cron'
  ? /^(\d{1,2}) (\d{1,2}) \* \* ([*0-7]|1-5)$/.exec(rule.trigger.expression) : null

type RoutineFormProps = {
  rule?: EditableRoutine; busy: boolean; error: string; save: (input: RoutineInput) => void; close: () => void; history?: () => void;
}
export function RoutineForm(props: RoutineFormProps) {
  const { rule } = props
  return rule?.trigger.kind === 'watch' ? <WatchRoutineForm {...props} rule={rule} trigger={rule.trigger} /> : <ScheduleForm {...props} />
}

function ScheduleForm({ rule, busy, error, save, close, history }: RoutineFormProps) {
  const [proposal, setProposal] = useState<EditableRoutine | undefined>(rule)
  const [version, setVersion] = useState(0)
  const [interpreting, setInterpreting] = useState(false)
  const [grants, setGrants] = useState<RoutineGrant[]>(rule?.grants ?? [])
  const [browserUrl, setBrowserUrl] = useState(rule?.browserUrl ?? '')
  const schedule = simpleSchedule(proposal)
  const weekday = schedule?.[3]
  const interval = proposal?.trigger.kind === 'interval' || proposal?.trigger.kind === 'schedule' ? proposal.trigger.everyMinutes : undefined
  const frequency = interval ? 'interval' : proposal?.trigger.kind === 'cron' && !schedule ? 'custom' : weekday === '1-5' ? 'weekdays' : weekday && weekday !== '*' ? 'weekly' : 'daily'
  return <RoutineDialog key={version} editing={!!rule} allowWeekdays allowInterval busy={busy || interpreting} error={error} close={close} history={history}
    natural={rule && <RoutineNaturalEdit busy={busy || interpreting} propose={async text => {
      setInterpreting(true)
      try {
        const next = await post<RoutineInput>('routines/' + rule.id + '/preview', { text })
        setProposal({ ...rule, ...next }); setVersion(value => value + 1)
      } finally { setInterpreting(false) }
    }} />}
    proposed={version > 0}
    extra={<RoutineGrants value={grants} change={setGrants} browserUrl={browserUrl} changeUrl={setBrowserUrl} />}
    initial={{ what: proposal?.instruction ?? '', title: proposal?.title, timezone: proposal?.timezone, frequency,
      everyMinutes: interval ?? 5, expression: proposal?.trigger.kind === 'cron' ? proposal.trigger.expression : '',
      day: frequency === 'weekly' ? Number(weekday) % 7 : 1, hour: schedule ? Number(schedule[2]) : 9, minute: schedule ? Number(schedule[1]) : 0 }}
    save={({ what, title, timezone, frequency, day, hour, minute, everyMinutes, expression }) => save({
      title: title ?? (what.length > 55 ? what.slice(0, 55).replace(/\s+\S*$/, '') + '…' : what),
      instruction: what, ...(timezone ? { timezone } : {}), grants, ...(grants.includes('browser') && browserUrl.trim() ? { browserUrl: browserUrl.trim() } : {}),
      trigger: frequency === 'interval' ? { kind: 'interval', everyMinutes: everyMinutes! }
        : { kind: 'cron', expression: frequency === 'custom' ? expression! : `${minute} ${hour} * * ${frequency === 'weekdays' ? '1-5' : frequency === 'weekly' ? day : '*'}` },
    })} />
}
