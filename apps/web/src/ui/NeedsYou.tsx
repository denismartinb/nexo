import { useEffect, useId, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, Check, CircleHelp, Mail, ShieldCheck } from 'lucide-react'
import { sortInbox, type InboxCard } from '@nexo/contracts/v21'
import { optionalRequest, post, sessionUserKey } from '../client'
import { approvalDetails, isConnectorAttention } from '../brisa/approval'
import { needsYou } from '../brisa/mission-list'
import { plainExcerpt } from '../rich-content'
import { copy } from '../copy/es'
import type { Mission } from '../mission-types'
import { DayMissionActions, type DayActions, type PendingMail } from './DayMissionActions'
import s from './NeedsYou.module.css'

export function NeedsYou({ missions, actions, pendingMail, open }: {
  missions: Mission[]; actions: DayActions; pendingMail: PendingMail[]; open: (id?: string) => void;
}) {
  const heading = useId(), uid = sessionUserKey()
  const inbox = useQuery({ queryKey: ['brisa', uid, 'inbox'], enabled: missions.some(mission => !!mission.f1),
    queryFn: ({ signal }) => optionalRequest<{ cards: InboxCard[] }>('inbox', { signal }).then(value => value ?? null) })
  const revision = missions.filter(mission => mission.f1)
    .map(mission => [mission.id, mission.state, mission.f1?.attentionCount, mission.f1?.attention.map(item => item.id).join(',')].join(':')).join('|')
  const cache = useQueryClient()
  useEffect(() => { if (revision) void cache.invalidateQueries({ queryKey: ['brisa', uid, 'inbox'] }) }, [revision, cache, uid])
  const fallback: InboxCard[] = missions.filter(needsYou).flatMap(mission => (mission.f1?.attention ?? []).filter(item => item.state === 'open').map(attention => ({
    attention, missionTitle: mission.goal, icon: 'mail' as const,
    actions: attention.options.slice(0, 2).map(option => ({ id: option.id, label: option.label, primary: option.style === 'primary', effect: 'resolve' as const })),
  })))
  const cards = sortInbox((inbox.data?.cards ?? fallback).filter(card => {
    const mission = missions.find(mission => mission.id === card.attention.missionId)
    return (!mission || mission.state === 'waiting' && !mission.block) &&
      (card.attention.kind !== 'decision' || card.attention.options.some(option => option.id !== 'open' && option.id !== 'pause'))
  }))
  const legacy = missions.filter(mission => !mission.f1 && needsYou(mission))
  const mails = pendingMail.filter(mail => {
    const mission = missions.find(entry => entry.id === mail.missionId)
    return !mission || !mission.block && ['waiting', 'running'].includes(mission.state) && !legacy.includes(mission)
  })
  const count = cards.length + legacy.length + mails.length
  const visibleCards = cards.slice(0, 3)
  const visibleLegacy = legacy.slice(0, 3 - visibleCards.length)
  const visibleMails = mails.slice(0, 3 - visibleCards.length - visibleLegacy.length)
  if (!count) return null
  return <section className={s.section} aria-labelledby={heading}>
    <header><h2 id={heading}>{copy.v21.needsYou}</h2><div><span>{copy.v21.pending(count)}</span>{count > 3 && <button onClick={() => open()} aria-label="Ver todas las misiones pendientes">Ver todas <ArrowUpRight size={12} /></button>}</div></header>
    <div className={s.cards}>{visibleCards.map(card => <InboxItem key={card.attention.id} card={card} open={() => open(card.attention.missionId)} />)}
      {visibleLegacy.map(mission => <LegacyInboxItem key={mission.id} mission={mission} actions={actions} email={pendingMail.find(mail => mail.missionId === mission.id)} open={() => open(mission.id)} />)}
      {visibleMails.map(mail => <article className={s.card} key={mail.id}><div className={s.label}><Mail size={15} /><span>Correo</span></div><h3>{plainExcerpt(mail.title, 88)}</h3><p>{plainExcerpt(mail.notice ?? '', 120)}</p>
        <button className={s.primary} onClick={() => mail.missionId && open(mail.missionId)}>Revisar correo <ArrowUpRight size={14} /></button></article>)}
    </div>
  </section>
}

function LegacyInboxItem({ mission, actions, email, open }: { mission: Mission; actions: DayActions; email?: PendingMail; open: () => void }) {
  const decision = mission.decisions.find(item => !item.choice)
  const details = decision && approvalDetails(mission, decision)
  return <article className={s.card}>
    <div className={s.label}><ShieldCheck size={15} /><span>{plainExcerpt(mission.goal, 80)}</span><button aria-label={copy.v21.openMission} onClick={open}><ArrowUpRight size={15} /></button></div>
    <h3>{plainExcerpt(decision?.question ?? details?.node?.title ?? 'Tu misión necesita una decisión', 88)}</h3>
    <p>{decision?.actionSummary ? plainExcerpt(decision.actionSummary, 120) : 'Revisa este paso para continuar con tu misión.'}</p>
    <DayMissionActions mission={mission} actions={actions} email={email} open={open} />
  </article>
}

export function InboxItem({ card, open }: { card: InboxCard; open: () => void }) {
  const { attention: item } = card, cache = useQueryClient(), uid = sessionUserKey(), title = useId()
  const connector = isConnectorAttention(item)
  const [state, setState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle'), [paused, setPaused] = useState(false)
  const safe = item.kind !== 'approval' || !!(item.action?.verb.trim() && item.action.target.trim() && item.action.summary.trim())
  async function resolve(choice: string) {
    if (state === 'sending' || state === 'done') return
    setState('sending'); setPaused(choice === 'pause')
    try {
      await post('attention/' + encodeURIComponent(item.id) + '/resolve', { choice }, { 'Idempotency-Key': crypto.randomUUID() })
      setState('done')
      void cache.invalidateQueries({ queryKey: ['brisa', uid] })
    } catch { setState('error') }
  }
  const Icon = item.kind === 'approval' ? Mail : item.kind === 'decision' ? CircleHelp : ShieldCheck
  const controls = card.actions.filter(action => action.primary).slice(0, 2)
  const primary = controls.length ? controls : card.actions.slice(0, 1)
  return <article className={s.card} data-kind={item.kind} aria-labelledby={title} aria-busy={state === 'sending'}>
    <div className={s.label}><Icon size={15} /><span>{item.kind === 'approval' ? 'OK pendiente' : item.kind === 'decision' ? 'Tu elección' : 'Necesito algo'} · {plainExcerpt(card.missionTitle, 80)}</span>
      <button aria-label={copy.v21.openMission} onClick={open}><ArrowUpRight size={15} /></button></div>
    <h3 id={title}>{plainExcerpt(item.title, 88)}</h3>
    {state === 'done' ? <p className={s.result} role="status"><Check size={16} />{paused ? copy.v21.nowPaused : copy.v21.resolved}</p> : <>
      {item.action && <p>{plainExcerpt(item.action.summary, 120)}</p>}
      {!connector && item.preview?.type === 'image' && /^(?:https:\/\/|\/(?!\/))/i.test(item.preview.href) && <button className={s.image} onClick={open}><img src={item.preview.href} alt="Vista previa" loading="lazy" /></button>}
      {card.preview?.type === 'text' && !item.action && <p>{plainExcerpt(card.preview.text, 120)}</p>}
      {state === 'error' && <p role="status">{copy.v21.failed}</p>}
      <div className={s.actions}>{connector ? <button className={s.primary} onClick={open}>Revisar acción</button> : <>{primary.map(action => <button key={action.id} className={s.primary}
        disabled={state === 'sending' || action.effect === 'resolve' && action.id !== 'reject' && !safe}
        onClick={() => action.effect !== 'resolve' || item.preview?.type === 'text' && item.preview.editable ? open() : void resolve(action.id)}>{action.label}</button>)}
        <button className={s.secondary} disabled={state === 'sending'} onClick={() => void resolve('pause')}>{copy.v21.nowNot}</button></>}
      </div>
    </>}
  </article>
}
