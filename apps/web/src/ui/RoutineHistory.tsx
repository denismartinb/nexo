import type { Agenda, Rule } from '../live-automations'
import { copy } from '../copy/es'
import { TopicObservation } from './TopicObservation'
import { RoutineStatePanel } from './RoutineStatePanel'
import day from './DaySection.module.css'
import s from '../brisa/MissionChats.module.css'

export function RoutineHistory({ runs, open, rule, toggle, busy }: {
  runs: Agenda['recent']; open: (id: string) => void; rule: Rule; toggle: (id: string, active: boolean) => void; busy: boolean;
}) {
  return <section className={s.list} id="chats-list" tabIndex={-1} aria-label={copy.routineHistory}>
    {(rule.trigger.kind === 'monitor' || rule.trigger.kind === 'watch') && <section className="surface stack" aria-label="Detalle del tema">
      {rule.lastNotice && <p>{rule.lastNotice}</p>}
      <TopicObservation observations={rule.observations} html={rule.trigger.kind === 'monitor' && rule.trigger.format === 'html'} />
      <div className={day.switchRow}><span>{rule.active ? 'Activa' : 'En pausa'}</span>
        <button type="button" role="switch" aria-checked={rule.active} aria-label={rule.title} disabled={busy} onClick={() => toggle(rule.id, !rule.active)}><span /></button></div>
    </section>}
    {!rule.active && rule.pausedReason && <p className="surface" role="status">En pausa. {rule.pausedReason}</p>}
    <RoutineStatePanel id={rule.id} />
    {runs.length ? runs.map(run => <article className="surface stack" key={run.id}>
      <time dateTime={new Date(run.at).toISOString()}>{new Date(run.at).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' })}</time>
      <p>{run.notice ?? copy.routineRun[run.state]}</p>
      {run.missionId && <button className="button secondary" onClick={() => open(run.missionId!)}>{copy.openChat}</button>}
    </article>) : <p>{copy.emptyHistory}</p>}
  </section>
}
