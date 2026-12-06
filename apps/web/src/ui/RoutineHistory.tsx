import type { Agenda } from '../live-automations'
import { copy } from '../copy/es'
import s from '../brisa/MissionChats.module.css'

export function RoutineHistory({ runs, open }: { runs: Agenda['recent']; open: (id: string) => void }) {
  return <section className={s.list} id="chats-list" tabIndex={-1} aria-label={copy.routineHistory}>
    {runs.length ? runs.map(run => <article className="surface stack" key={run.id}>
      <time dateTime={new Date(run.at).toISOString()}>{new Date(run.at).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' })}</time>
      <p>{run.notice ?? copy.routineRun[run.state]}</p>
      {run.missionId && <button className="button secondary" onClick={() => open(run.missionId!)}>{copy.openChat}</button>}
    </article>) : <p>{copy.emptyHistory}</p>}
  </section>
}
