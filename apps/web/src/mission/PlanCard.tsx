import { useEffect, useRef, useState } from 'react'
import type { AttentionItem, PlanStep } from '@nexo/contracts'
import { formatDuration } from '../../../../packages/contracts/src/mission-display'
import type { Mission } from '../mission-types'
import type { MissionActions } from '../ui/MissionBlock'
import s from './presentation.module.css'

const states: Record<PlanStep['state'], string> = {
  pending: 'Pendiente', active: 'En curso', waiting_user: 'Espera tu OK', done: 'Hecho', skipped: 'Saltado', failed: 'Incompleto',
}
export function PlanCard({ plan, proposal, actions, readOnly }: {
  plan: NonNullable<Mission['threadPlan']>; proposal?: AttentionItem; actions: MissionActions; readOnly?: boolean
}) {
  const card = useRef<HTMLElement>(null)
  const [pinned, setPinned] = useState(false), [open, setOpen] = useState<string>(), [expanded, setExpanded] = useState(false)
  const done = plan.steps.filter(step => step.state === 'done').length
  const total = plan.steps.filter(step => step.state !== 'skipped').length
  const waiting = plan.steps.filter(step => step.state === 'waiting_user').length
  useEffect(() => {
    const element = card.current, root = element?.closest('#mission-thread')
    if (!element || !root) return
    const observer = new IntersectionObserver(([entry]) => setPinned(
      !entry.isIntersecting && !!entry.rootBounds && entry.boundingClientRect.bottom <= entry.rootBounds.top), { root })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const proposed = plan.status === 'proposed'
  const complete = plan.status === 'done'
  return <section ref={card} className={s.plan} tabIndex={-1} aria-label={proposed ? 'Plan propuesto' : 'Plan'}>
    {pinned && !complete && <button type="button" className={s.planPinned + ' nx-plan-glass'} onClick={() => {
      card.current?.scrollIntoView({ block: 'start' })
      card.current?.focus({ preventScroll: true })
    }}>Plan · {done} de {total}{waiting ? ' · ' + waiting + ' espera tu OK' : ''} <span aria-hidden="true">›</span></button>}
    {complete && <button type="button" className={s.planDone} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <span aria-hidden="true">✓</span> {done} de {total} pasos{plan.durationMs !== undefined ? ' · ' + formatDuration(plan.durationMs) : ''}
      <span className={s.chevron} aria-hidden="true">›</span>
    </button>}
    {(!complete || expanded) && <>
      {!complete && <header className={s.planHeader}><h3>{proposed ? 'Plan propuesto' : 'Plan'}</h3>
        <progress max={total || 1} value={done} aria-label="Progreso del plan" /><span>{done} de {total}</span></header>}
      <ol className={s.planRows}>{plan.steps.map(step => {
        const actionable = !readOnly && plan.status === 'running' && ['pending', 'active', 'waiting_user'].includes(step.state)
        return <li key={step.id} data-state={step.state}>
          <button type="button" className={s.planRow} aria-expanded={open === step.id}
            onClick={() => setOpen(open === step.id ? undefined : step.id)}>
            <i aria-hidden="true">{step.state === 'done' ? '✓' : step.state === 'failed' ? '!' : step.state === 'skipped' ? '−' : ''}</i>
            <span><strong>{step.title}</strong><small>{step.sub ?? states[step.state]}{step.sub && step.state === 'waiting_user' ? ' · ' + states[step.state] : ''}</small></span>
            <span className={s.chevron} aria-hidden="true">{open === step.id ? '⌄' : '›'}</span>
          </button>
          {open === step.id && <div className={s.planDetail}>
            <p>{step.detail || step.sub || states[step.state]}</p>
            {actionable && <div className={s.planActions}>
              <button className="button secondary" disabled={actions.busy} onClick={() => actions.editPlan?.(step)}>Cambiar</button>
              {step.state !== 'waiting_user' && <button className="button secondary" disabled={actions.busy} onClick={() => actions.planStep?.(step.id, 'skip')}>Saltar</button>}
              {step.state === 'active' && <button className={`button secondary ${s.stopStep}`} disabled={actions.busy} onClick={() => actions.planStep?.(step.id, 'stop')}>Parar</button>}
            </div>}
          </div>}
        </li>
      })}</ol>
      {proposed && !readOnly && <div className={s.planActions}>
        <button className="button secondary" disabled={actions.busy || !proposal} onClick={() => actions.editPlan?.()}>Cambiar el plan</button>
        <button className="button primary" disabled={actions.busy || !proposal} onClick={() => proposal && actions.resolveAttention(proposal.id, 'start')}>Empezar</button>
      </div>}
    </>}
  </section>
}
