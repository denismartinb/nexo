import { useLayoutEffect, useRef, useState } from 'react'
import { copy } from '../copy/es'
import type { Mission } from '../mission-types'
import type { Agenda, Reminder, Rule } from '../live-automations'
import { isPeriodic, isRoutineResult } from '../routine-reminders'
import { activeNodes } from '../mission-utils'
import { approvalDetails } from '../brisa/approval'
import { DayMissionActions, type DayActions, type PendingMail } from './DayMissionActions'
import { TopicObservation } from './TopicObservation'
import { RemindersSection } from './RemindersSection'
import s from './DaySection.module.css'

export function DaySection({ missions, rules, recent, reminders = [], remindersUpdating, open, openRoutine, openHistory = openRoutine, createRoutine, routineSaveCount, canEditRoutine, editRoutine, toggle, busy, actions, pendingMail }: {
  missions: Mission[]; rules: Rule[]; recent: Agenda['recent']; open: (id?: string) => void;
  openRoutine: (id: string) => void; openHistory?: (id: string) => void; createRoutine?: () => void; toggle: (id: string, active: boolean) => void; busy: boolean;
  routineSaveCount?: number; canEditRoutine?: (id: string) => boolean; editRoutine?: (id: string) => void;
  actions: DayActions; pendingMail: PendingMail[];
  reminders?: Reminder[];
  remindersUpdating?: boolean;
}) {
  const [filter, setFilter] = useState('Todo')
  const carousel = useRef<HTMLDivElement>(null)
  const lastRoutineSave = useRef(routineSaveCount)
  useLayoutEffect(() => {
    if (lastRoutineSave.current !== routineSaveCount) {
      lastRoutineSave.current = routineSaveCount
      setFilter('Rutinas')
    }
    if (carousel.current) carousel.current.scrollLeft = 0
  }, [filter, routineSaveCount])
  const emailFor = (mission: Mission) => pendingMail.find(email => email.missionId === mission.id)
  const needsAction = (mission: Mission) => !!(mission.f1?.attentionCount || mission.decisions.some(decision => !decision.choice) || emailFor(mission))
  const current = missions.filter(mission => ['running', 'queued'].includes(mission.state) && !needsAction(mission)).reverse().slice(0, 3)
  const review = missions.filter(mission => needsAction(mission) || mission.state === 'waiting' || mission.state === 'failed').reverse().slice(0, 3)
  const completed = missions.filter(mission => mission.state === 'completed' && !emailFor(mission) && !isRoutineResult(mission, rules, recent)).reverse().slice(0, 3)
  const missionActions = (mission: Mission) => <DayMissionActions mission={mission} actions={actions} email={emailFor(mission)} open={() => open(mission.id)} />
  const isWatch = (rule: Rule) => rule.trigger.kind === 'monitor' || rule.trigger.kind === 'watch'
  const watches = rules.filter(isWatch)
  const routines = rules.filter(rule => !isWatch(rule))
  const showMissions = filter === 'Todo' || filter === 'En curso'
  const showTopics = filter === 'Todo' || filter === 'Temas'
  const showRoutines = filter === 'Todo' || filter === 'Rutinas'
  const showCompleted = filter === 'Todo'
  const showReminders = (filter === 'Todo' || filter === 'Recordatorios') && (!!reminders.length || rules.some(isPeriodic) || filter === 'Recordatorios')
  const empty = !(showReminders || showMissions && current.length || showCompleted && (completed.length || review.length) || showTopics && watches.length || showRoutines && routines.length)
  const emptyText = filter === 'Recordatorios' ? copy.emptyReminders : filter === 'Temas' ? copy.emptyTopics : filter === 'Rutinas' ? copy.emptyRoutines :
    filter === 'En curso' ? copy.emptyCurrent : copy.emptyDay
  const description = (rule: Rule) => rule.action.kind === 'mission' ? rule.action.goal : rule.action.text
  const displayTime = (at: number) => new Date(at).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })
  const editButton = (rule: Rule) => canEditRoutine?.(rule.id) && <button className={s.editRoutine} onClick={() => editRoutine?.(rule.id)} aria-label={'Editar rutina: ' + rule.title}>Editar</button>
  function routineCard(rule: Rule, topic = false, mobile = false) {
    const schedule = rule.humanSchedule ?? (rule.nextAt === null ? undefined : displayTime(rule.nextAt))
    const run = topic ? recent.find(item => item.ruleId === rule.id) : undefined
    return <article className={`${s.card} ${topic ? s.topicCard : s.routineCard} ${topic ? rule === watches[0] ? s.featuredTopic : '' : rule === routines[0] ? s.darkRoutine : ''}`} key={rule.id}><span className={s.tag}>{topic ? 'Tema' : schedule ? 'Rutina · ' + schedule : 'Rutina'}</span>
      <h3><button className={s.ruleLink} onClick={() => topic ? openHistory(rule.id) : openRoutine(rule.id)}>{rule.title}</button></h3>
      <p className={s.ruleDescription}>{rule.humanSchedule ?? description(rule)}</p>
      {!topic && editButton(rule)}
      {rule.lastNotice && <p role="status">{rule.lastNotice}</p>}
      {rule.trigger.kind === 'monitor' && <TopicObservation observations={rule.observations} html={rule.trigger.format === 'html'} chart={mobile ? 'mobile' : 'desktop'} />}
      {run && <p>{run.notice ?? copy.routineRun[run.state]} · <time dateTime={new Date(run.at).toISOString()}>{displayTime(run.at)}</time></p>}
      {!topic && <div className={s.switchRow}><span>{rule.active ? 'Activa' : 'En pausa'}</span>
        <button role="switch" aria-checked={rule.active} aria-label={rule.title} disabled={busy} onClick={() => toggle(rule.id, !rule.active)}><span /></button></div>}
    </article>
  }
  const addRoutine = createRoutine && <button className={`button secondary ${s.createRoutine}`} onClick={createRoutine}>Crear rutina</button>
  return <section className={s.day} aria-labelledby="day-title"><header><h2 id="day-title">{copy.day}</h2>
    <div className={s.filters} aria-label="Filtrar tu día">{copy.filters.map(item => <button key={item} aria-pressed={item === filter} onClick={() => setFilter(item)}>{item}</button>)}</div></header>
    {filter === 'Temas' && <p>Datos y páginas que me pediste vigilar.</p>}
    <div className={s.desktop}>{empty && !(filter === 'Rutinas' && addRoutine) && <p className={s.empty}>{emptyText}</p>}
    {(!empty || showRoutines && addRoutine) && <div className={s.cards} ref={carousel}>
      {showMissions && current.map(mission => {
        const nodes = activeNodes(mission)
        const description = mission.f1?.statusPhrase ?? copy.thinking
        return <article className={`${s.card} ${s.missionCard}`} key={mission.id}><span className={`${s.tag} ${s.active}`}>{copy.working}</span>
          <h3>{mission.goal}</h3><p>{description}</p><div className={s.progress}>{nodes.slice(0, 3).map(node =>
            <div key={node.id}><span>{node.title}</span><progress aria-label={node.title} max={1} value={mission.steps[node.id]?.state === 'done' ? 1 : 0} /></div>)}</div>
          {missionActions(mission)}</article>
      })}
      {showCompleted && review.map(mission => <article className={`${s.card} ${s.missionCard}`} key={mission.id}>
        <span className={`${s.tag} ${s.waiting}`}>{needsAction(mission) ? copy.approval : 'Para revisar'}</span>
        <h3>{mission.goal}</h3><p>{reviewMessage(mission)}</p>{missionActions(mission)}</article>)}
      {showCompleted && completed.map(mission => <article className={`${s.card} ${s.missionCard}`} key={mission.id}><span className={s.tag}>Terminado</span>
        <h3>{mission.goal}</h3><button className={s.open} onClick={() => open(mission.id)}>Ver resultado ↗</button></article>)}
      {showTopics && watches.map(rule => routineCard(rule, true))}{showRoutines && routines.map(rule => routineCard(rule))}
      {showRoutines && addRoutine && <article className={s.card}><h3>Rutinas</h3>
        {!routines.length && <p>{copy.emptyRoutines}</p>}{addRoutine}</article>}
    </div>}{showReminders && <RemindersSection reminders={reminders} updating={remindersUpdating} open={id => open(id)} openRoutine={openHistory} />}</div>
    <div className={s.mobileDay}><section className={s.mobileCurrent} aria-label={copy.working}><header><h2>{copy.working}</h2><small>{current.length}</small></header>{!current.length ? <p>{copy.emptyDay}</p> : current.map(mission =>
      <button key={mission.id} onClick={() => open(mission.id)}><span>{mission.goal}</span><small>{copy.working} ↗</small></button>)}</section>
      {!!review.length && <section className={s.mobileCurrent} aria-label="Para revisar"><h2>Para revisar</h2>{review.map(mission =>
        <article className={s.mobileMission} key={mission.id}><h3>{mission.goal}</h3><p>{reviewMessage(mission)}</p>{missionActions(mission)}</article>)}</section>}
      {!!completed.length && <section className={s.mobileCurrent}><h2>Encargos terminados</h2>{completed.map(mission =>
        <button key={mission.id} onClick={() => open(mission.id)}><span>{mission.goal}</span><small>Ver resultado ↗</small></button>)}</section>}
      {(!!reminders.length || rules.some(isPeriodic)) && <RemindersSection reminders={reminders} updating={remindersUpdating} open={id => open(id)} openRoutine={openHistory} />}
      {!!watches.length && <><h2>Tus temas</h2><div className={s.cards}>{watches.map(rule => routineCard(rule, true, true))}</div></>}
      {(!!routines.length || addRoutine) && <section className={s.mobileRoutines} aria-label={copy.routines}><header><h2>{copy.routines}</h2>{addRoutine}</header>
        {!routines.length && <p>{copy.emptyRoutines}</p>}{routines.map(rule => <article className={s.mobileRoutine} key={rule.id}>
        <span><button className={s.ruleLink} onClick={() => openRoutine(rule.id)}>{rule.title}</button><small>{rule.active ? rule.humanSchedule ?? 'Activa' : 'En pausa'}</small>{editButton(rule)}</span><div className={s.switchRow}><button role="switch" aria-checked={rule.active} aria-label={rule.title} disabled={busy} onClick={() => toggle(rule.id, !rule.active)}><span /></button></div></article>)}</section>}
    </div>
  </section>

  function reviewMessage(mission: Mission) {
    const decision = mission.decisions.find(item => !item.choice)
    return mission.f1?.attention[0]?.title ?? (decision && approvalDetails(mission, decision).node?.instruction)
      ?? (emailFor(mission) ? 'Hay un correo pendiente de tu revisión.' : mission.state === 'failed' || mission.block
        ? 'No pude completar el encargo.' : 'El encargo está en pausa.')
  }
}
