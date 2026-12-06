import { useState } from 'react'
import { copy } from '../copy/es'
import type { Mission } from '../mission-types'
import type { Rule } from '../live-automations'
import { activeNodes } from '../mission-utils'
import { approvalDetails } from '../brisa/approval'
import { missionBlockMessage } from '../brisa/mission-message'
import s from './DaySection.module.css'

export function DaySection({ missions, rules, open, toggle, busy }: {
  missions: Mission[]; rules: Rule[]; open: (id?: string) => void; toggle: (id: string, active: boolean) => void; busy: boolean;
}) {
  const [filter, setFilter] = useState('Todo')
  const current = missions.filter(mission => ['running', 'queued', 'waiting'].includes(mission.state)).reverse().slice(0, 3)
  const isWatch = (rule: Rule) => rule.trigger.kind === 'monitor' || rule.trigger.kind === 'watch'
  const watches = rules.filter(isWatch)
  const routines = rules.filter(rule => !isWatch(rule))
  const showMissions = filter === 'Todo' || filter === 'En curso'
  const showTopics = filter === 'Todo' || filter === 'Temas'
  const showRoutines = filter === 'Todo' || filter === 'Rutinas'
  const empty = !(showMissions && current.length || showTopics && watches.length || showRoutines && routines.length)
  function routineCard(rule: Rule, topic = false) {
    return <article className={`${s.card} ${s.routine}`} key={rule.id}><span className={s.tag}>{topic ? 'Tema' : 'Rutina'}</span>
      <h3>{rule.title}</h3>{rule.humanSchedule && <p>{rule.humanSchedule}</p>}<p>{rule.nextAt ? `Próxima vez: ${new Date(rule.nextAt).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })}` : rule.active ? 'Te avisaré cuando haya novedades.' : 'En pausa hasta que tú quieras.'}</p>
      {rule.lastNotice && <p role="status">{rule.lastNotice}</p>}
      <div className={s.switchRow}><span>{rule.active ? 'Activa' : 'En pausa'}</span>
        <button role="switch" aria-checked={rule.active} aria-label={rule.title} disabled={busy} onClick={() => toggle(rule.id, !rule.active)}><span /></button></div>
    </article>
  }
  return <section className={s.day} aria-labelledby="day-title"><header><h2 id="day-title">{copy.day}</h2>
    <div className={s.filters} aria-label="Filtrar tu día">{copy.filters.map(item => <button key={item} aria-pressed={item === filter} onClick={() => setFilter(item)}>{item}</button>)}</div></header>
    <div className={s.desktop}>{empty ? <p className={s.empty}>{copy.emptyDay}</p> : <div className={s.cards}>
      {showMissions && current.map(mission => {
        const waiting = mission.decisions.some(decision => !decision.choice) || !!mission.block
        const nodes = activeNodes(mission)
        const decision = mission.decisions.find(decision => !decision.choice)
        const description = (decision && approvalDetails(mission, decision).node?.instruction) ?? missionBlockMessage(mission.block) ?? mission.plan.at(-1)?.reason ?? copy.thinking
        return <article className={s.card} key={mission.id}><span className={`${s.tag} ${waiting ? s.waiting : s.active}`}>{waiting ? copy.approval : copy.working}</span>
          <h3>{mission.goal}</h3><p>{description}</p><div className={s.progress}>{nodes.slice(0, 3).map(node =>
            <div key={node.id}><span>{node.title}</span><progress aria-label={node.title} max={1} value={mission.steps[node.id]?.state === 'done' ? 1 : 0} /></div>)}</div>
          <button className={s.open} onClick={() => open(mission.id)}>{copy.openChat}</button></article>
      })}
      {showTopics && watches.map(rule => routineCard(rule, true))}{showRoutines && routines.map(rule => routineCard(rule))}
    </div>}</div>
    <div className={s.mobileDay}><section className={s.mobileCurrent}><h2>{copy.working}</h2>{!current.length ? <p>{copy.emptyDay}</p> : current.map(mission =>
      <button key={mission.id} onClick={() => open(mission.id)}><span>{mission.goal}</span><small>{mission.decisions.some(decision => !decision.choice) || mission.block ? copy.approval : copy.working} ↗</small></button>)}</section>
      {!!watches.length && <><h2>Tus temas</h2><div className={s.cards}>{watches.map(rule => routineCard(rule, true))}</div></>}
      {!!routines.length && <section className={s.mobileRoutines}><h2>{copy.routines}</h2>{routines.map(rule => <div className={s.mobileRoutine} key={rule.id}>
        <span>{rule.title}<small>{rule.active ? rule.humanSchedule ?? 'Activa' : 'En pausa'}</small></span><div className={s.switchRow}><button role="switch" aria-checked={rule.active} aria-label={rule.title} disabled={busy} onClick={() => toggle(rule.id, !rule.active)}><span /></button></div></div>)}</section>}
    </div>
  </section>
}
