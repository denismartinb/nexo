import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, CircleCheck, CircleDot, Clock, FileText, Repeat2 } from 'lucide-react'
import { copy } from '../copy/es'
import type { Mission } from '../mission-types'
import type { Agenda, Reminder, Rule } from '../live-automations'
import { isRoutineResult } from '../routine-reminders'
import { RoutineResult } from '../routines/cards/RoutineResult'
import { missionStatus } from '../brisa/MissionChats'
import { NeedsYou } from './NeedsYou'
import { HomeRoutines } from './HomeRoutines'
import { RemindersSection } from './RemindersSection'
import { plainExcerpt } from '../rich-content'
import type { DayActions, PendingMail } from './DayMissionActions'
import s from './HomeDashboard.module.css'

export function DaySection({ missions, rules, recent, reminders = [], remindersUpdating, open, openRoutine, openHistory = openRoutine, createRoutine, canEditRoutine, editRoutine, toggle, busy, actions, pendingMail, flashRoutine }: {
  missions: Mission[]; rules: Rule[]; recent: Agenda['recent']; open: (id?: string) => void;
  openRoutine: (id: string) => void; openHistory?: (id: string) => void; createRoutine?: () => void; toggle: (id: string, active: boolean) => void; busy: boolean;
  routineSaveCount?: number; canEditRoutine?: (id: string) => boolean; editRoutine?: (id: string) => void;
  actions: DayActions; pendingMail: PendingMail[]; reminders?: Reminder[]; remindersUpdating?: boolean;
  flashRoutine?: string;
}) {
  const [filter, setFilter] = useState<'all' | 'running' | 'done'>('all')
  const visible = missions.filter(mission => !isRoutineResult(mission, rules, recent))
    .filter(mission => filter === 'all' || (filter === 'running' ? ['running', 'queued', 'waiting', 'paused'].includes(mission.state) : mission.state === 'completed')).slice().reverse().slice(0, 8)
  const news = rules.filter(rule => rule.trigger.kind === 'monitor' || rule.trigger.kind === 'watch' && !!rule.lastNotice)
  const highlighted = news.find(rule => rule.id === flashRoutine)
  const target = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!highlighted || !target.current) return
    target.current.scrollIntoView({ block: 'center' })
    target.current.focus({ preventScroll: true })
  }, [highlighted?.id])
  const newsCards = (highlighted ? [highlighted, ...news.filter(rule => rule !== highlighted)] : news).slice(0, 8)
  return <div className={s.dashboard} id="day" role="region" aria-label="Tu día">
    <NeedsYou missions={missions} actions={actions} pendingMail={pendingMail} open={id => open(id)} />
    <section className={s.section} aria-labelledby="news-title"><header><div><h2 id="news-title">{copy.v21.news}</h2><p>{copy.v21.newsNote}</p></div><span /></header>
      {!newsCards.length ? <p className={s.empty}>{copy.v21.upToDate}</p> : <div className={s.grid}>{newsCards.map(rule => {
        const latest = rule.observations?.at(-1), values = (rule.observations ?? []).map(item => item.value).filter((value): value is number => typeof value === 'number').slice(-18)
        const min = Math.min(...values), span = Math.max(...values) - min || 1
        const line = values.map((value, i) => (i ? 'L' : 'M') + (i * 220 / Math.max(1, values.length - 1)) + ' ' + (40 - (value - min) / span * 34)).join(' ')
        return <article className={s.card} key={rule.id} data-highlighted={rule === highlighted || undefined}><button ref={rule === highlighted ? target : undefined} className={s.newsTitle} onClick={() => openHistory(rule.id)}><span className={s.meta}><span><Repeat2 size={12} />{rule.title}</span><ArrowUpRight size={13} /></span></button>
          {latest && <strong>{typeof latest.value === 'number' ? new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(latest.value) : typeof latest.value === 'boolean' ? latest.value ? 'Sí' : 'No' : latest.value}</strong>}
          {values.length > 1 && <svg viewBox="0 0 220 46" preserveAspectRatio="none" role="img" aria-label="Tendencia de las últimas observaciones"><path d={line} /></svg>}
          <RoutineResult display={rule.display} result={rule.lastDisplay} fallback={rule.lastNotice} /><small>{latest ? new Date(latest.at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : 'Última novedad'}</small></article>
      })}</div>}</section>
    <HomeRoutines rules={rules.filter(rule => rule.trigger.kind !== 'monitor')} open={openRoutine} history={openHistory} edit={editRoutine ? id => { if (canEditRoutine?.(id)) editRoutine(id); else openRoutine(id) } : undefined} toggle={toggle} busy={busy} create={createRoutine} />
    <RemindersSection reminders={reminders} updating={remindersUpdating} open={id => open(id)} openRoutine={openHistory} />
    <section className={s.section + ' ' + s.missionSection} aria-labelledby="missions-title"><header><h2 id="missions-title">{copy.v21.missions}</h2><button onClick={() => open()}>{copy.v21.viewAll}<ArrowUpRight size={12} /></button></header>
      <div className="nx-home-filters" role="group" aria-label="Filtrar misiones">{([['all', 'Todas'], ['running', 'En curso'], ['done', 'Hechas']] as const).map(([value, label]) => <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}</div>
      {!visible.length ? <div className={s.empty}><FileText size={24} /><strong>{copy.v21.noMissions}</strong><button className={s.smallAction} onClick={() => document.getElementById('goal')?.focus()}>{copy.v21.askSomething}</button></div>
        : <div className={s.grid}>{visible.map(mission => {
          const done = Object.values(mission.steps).filter(step => step.state === 'done').length, total = Object.keys(mission.steps).length
          const running = ['running', 'queued'].includes(mission.state), waiting = ['waiting', 'paused'].includes(mission.state)
          const Icon = running ? CircleDot : waiting ? Clock : CircleCheck
          return <button className={s.card + ' ' + s.missionCard} key={mission.id} data-running={running} onClick={() => open(mission.id)}>
            <div className={s.meta}><span><Icon size={13} />{missionStatus(mission)}</span><ArrowUpRight size={13} /></div><h3>{plainExcerpt(mission.ficha?.title ?? mission.goal, 88)}</h3>
            <p>{mission.f1?.statusPhrase ?? (running ? 'Me ocupo de ello' : mission.state === 'completed' ? 'El resultado está en tu misión' : 'Todo queda guardado en la misión')}</p>
            {running && total > 0 && <progress max={total} value={done} aria-label={done + ' de ' + total + ' pasos'} />}
            <footer><span>{total ? done + ' de ' + total + ' pasos' : 'Tu misión'}</span><span>Ver misión ↗</span></footer>
          </button>
        })}</div>}
    </section>
  </div>
}
