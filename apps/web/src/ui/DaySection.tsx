import { useState, type ReactNode } from 'react'
import { copy } from '../copy/es'
import type { Mission } from '../mission-types'
import type { Agenda, Rule } from '../live-automations'
import { activeNodes } from '../mission-utils'
import { approvalDetails } from '../brisa/approval'
import { missionBlockMessage } from '../brisa/mission-message'
import { TopicObservation } from './TopicObservation'
import s from './DaySection.module.css'

export function DaySection({ missions, rules, recent, open, openRoutine, createRoutine, routinePanel, toggle, busy }: {
  missions: Mission[]; rules: Rule[]; recent: Agenda['recent']; open: (id?: string) => void;
  openRoutine: (id: string) => void; createRoutine?: () => void; toggle: (id: string, active: boolean) => void; busy: boolean;
  routinePanel?: ReactNode;
}) {
  const [filter, setFilter] = useState('Todo')
  const current = missions.filter(mission => ['running', 'queued', 'waiting'].includes(mission.state)).reverse().slice(0, 3)
  const completed = missions.filter(mission => mission.state === 'completed').reverse().slice(0, 3)
  const isWatch = (rule: Rule) => rule.trigger.kind === 'monitor' || rule.trigger.kind === 'watch'
  const watches = rules.filter(isWatch)
  const routines = rules.filter(rule => !isWatch(rule))
  const showMissions = filter === 'Todo' || filter === 'En curso'
  const showTopics = filter === 'Todo' || filter === 'Temas'
  const showRoutines = filter === 'Todo' || filter === 'Rutinas'
  const showCompleted = filter === 'Todo'
  const empty = !(showMissions && current.length || showCompleted && completed.length || showTopics && watches.length || showRoutines && routines.length)
  const emptyText = filter === 'Temas' ? copy.emptyTopics : filter === 'Rutinas' ? copy.emptyRoutines :
    filter === 'En curso' ? copy.emptyCurrent : copy.emptyDay
  const description = (rule: Rule) => rule.action.kind === 'mission' ? rule.action.goal : rule.action.text
  const displayTime = (at: number) => new Date(at).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })
  function routineCard(rule: Rule, topic = false, mobile = false) {
    const schedule = rule.humanSchedule ?? (rule.nextAt === null ? undefined : displayTime(rule.nextAt))
    const run = topic ? recent.find(item => item.ruleId === rule.id) : undefined
    return <article className={`${s.card} ${topic ? s.topicCard : ''} ${topic ? rule === watches[0] ? s.featuredTopic : '' : rule === routines[0] ? s.darkRoutine : ''}`} key={rule.id}><span className={s.tag}>{topic ? 'Tema' : schedule ? 'Rutina · ' + schedule : 'Rutina'}</span>
      <h3><button className={s.ruleLink} onClick={() => openRoutine(rule.id)}>{rule.title}</button></h3>
      <p className={s.ruleDescription}>{rule.humanSchedule ?? description(rule)}</p>
      {rule.lastNotice && <p role="status">{rule.lastNotice}</p>}
      {rule.trigger.kind === 'monitor' && <TopicObservation observations={rule.observations} html={rule.trigger.format === 'html'} chart={mobile ? 'mobile' : 'desktop'} />}
      {run && <p>{run.notice ?? copy.routineRun[run.state]} · <time dateTime={new Date(run.at).toISOString()}>{displayTime(run.at)}</time></p>}
      {!topic && <div className={s.switchRow}><span>{rule.active ? 'Activa' : 'En pausa'}</span>
        <button role="switch" aria-checked={rule.active} aria-label={rule.title} disabled={busy} onClick={() => toggle(rule.id, !rule.active)}><span /></button></div>}
    </article>
  }
  const addRoutine = createRoutine && <button className={`button secondary ${s.createRoutine}`} onClick={createRoutine}>Crear rutina</button>
  return <section className={s.day} aria-labelledby="day-title"><header><h2 id="day-title">{copy.day}</h2>
    {addRoutine}<div className={s.filters} aria-label="Filtrar tu día">{copy.filters.map(item => <button key={item} aria-pressed={item === filter} onClick={() => setFilter(item)}>{item}</button>)}</div></header>
    {filter === 'Temas' && <p>Datos y páginas que me pediste vigilar.</p>}
    {routinePanel}
    <div className={s.desktop}>{empty ? <p className={s.empty}>{emptyText}</p> : <div className={s.cards}>
      {showMissions && current.map(mission => {
        const waiting = !!mission.f1?.attentionCount || mission.decisions.some(decision => !decision.choice) || !!mission.block
        const nodes = activeNodes(mission)
        const decision = mission.decisions.find(decision => !decision.choice)
        const description = mission.f1?.attention[0]?.title ?? mission.f1?.statusPhrase ?? (decision && approvalDetails(mission, decision).node?.instruction) ?? missionBlockMessage(mission.block) ?? mission.plan.at(-1)?.reason ?? copy.thinking
        return <article className={s.card} key={mission.id}><span className={`${s.tag} ${waiting ? s.waiting : s.active}`}>{waiting ? copy.approval : copy.working}</span>
          <h3>{mission.goal}</h3><p>{description}</p><div className={s.progress}>{nodes.slice(0, 3).map(node =>
            <div key={node.id}><span>{node.title}</span><progress aria-label={node.title} max={1} value={mission.steps[node.id]?.state === 'done' ? 1 : 0} /></div>)}</div>
          <button className={s.open} onClick={() => open(mission.id)}>{copy.openChat}</button></article>
      })}
      {showCompleted && completed.map(mission => <article className={s.card} key={mission.id}><span className={s.tag}>Terminado</span>
        <h3>{mission.goal}</h3><button className={s.open} onClick={() => open(mission.id)}>Ver resultado ↗</button></article>)}
      {showTopics && watches.map(rule => routineCard(rule, true))}{showRoutines && routines.map(rule => routineCard(rule))}
    </div>}</div>
    <div className={s.mobileDay}><section className={s.mobileCurrent}><header><h2>{copy.working}</h2>{addRoutine}<small>{current.length}</small></header>{!current.length ? <p>{copy.emptyDay}</p> : current.map(mission =>
      <button key={mission.id} onClick={() => open(mission.id)}><span>{mission.goal}</span><small>{mission.f1?.attentionCount || mission.decisions.some(decision => !decision.choice) || mission.block ? copy.approval : copy.working} ↗</small></button>)}</section>
      {!!completed.length && <section className={s.mobileCurrent}><h2>Encargos terminados</h2>{completed.map(mission =>
        <button key={mission.id} onClick={() => open(mission.id)}><span>{mission.goal}</span><small>Ver resultado ↗</small></button>)}</section>}
      {!!watches.length && <><h2>Tus temas</h2><div className={s.cards}>{watches.map(rule => routineCard(rule, true, true))}</div></>}
      {!!routines.length && <section className={s.mobileRoutines} aria-label={copy.routines}>{routines.map(rule => <div className={s.mobileRoutine} key={rule.id}>
        <span><button className={s.ruleLink} onClick={() => openRoutine(rule.id)}>{rule.title}</button><small>{rule.active ? rule.humanSchedule ?? 'Activa' : 'En pausa'}</small></span><div className={s.switchRow}><button role="switch" aria-checked={rule.active} aria-label={rule.title} disabled={busy} onClick={() => toggle(rule.id, !rule.active)}><span /></button></div></div>)}</section>}
    </div>
  </section>
}
