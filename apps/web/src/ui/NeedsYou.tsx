import { useEffect, useId, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, Check, CircleHelp, Mail, ShieldCheck } from 'lucide-react'
import { sortInbox, type InboxCard } from '@nexo/contracts/v21'
import { optionalRequest, post, sessionUserKey } from '../client'
import { isConnectorAttention } from '../brisa/approval'
import { needsYou } from '../brisa/mission-list'
import { copy } from '../copy/es'
import type { Mission } from '../mission-types'
import { DayMissionActions, type DayActions, type PendingMail } from './DayMissionActions'
import s from './NeedsYou.module.css'

export function NeedsYou({ missions, actions, pendingMail, open }: {
  missions: Mission[]; actions: DayActions; pendingMail: PendingMail[]; open: (id: string) => void;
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
  if (!count) return null
  return <section className={s.section} aria-labelledby={heading}>
    <header><h2 id={heading}>{copy.v21.needsYou}</h2><span>{copy.v21.pending(count)}</span></header>
    <div className={s.cards}>{cards.map(card => <InboxItem key={card.attention.id} card={card} open={() => open(card.attention.missionId)} />)}
      {legacy.map(mission => <article className={s.card} key={mission.id}><div className={s.label}><ShieldCheck size={15} />{mission.goal}</div><h3>{mission.decisions.find(item => !item.choice)?.question ?? 'Revisar acción'}</h3>
        <DayMissionActions mission={mission} actions={actions} email={pendingMail.find(mail => mail.missionId === mission.id)} open={() => open(mission.id)} /></article>)}
      {mails.map(mail => <article className={s.card} key={mail.id}><div className={s.label}><Mail size={15} />Correo</div><h3>{mail.title}</h3><p>{mail.notice}</p>
        <button className={s.primary} onClick={() => mail.missionId && open(mail.missionId)}>Revisar correo <ArrowUpRight size={14} /></button></article>)}
    </div>
  </section>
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
    <div className={s.label}><Icon size={15} /><span>{item.kind === 'approval' ? 'OK pendiente' : item.kind === 'decision' ? 'Tu elección' : 'Necesito algo'} · {card.missionTitle}</span>
      <button aria-label={copy.v21.openMission} onClick={open}><ArrowUpRight size={15} /></button></div>
    <h3 id={title}>{item.title}</h3>
    {state === 'done' ? <p className={s.result} role="status"><Check size={16} />{paused ? copy.v21.nowPaused : copy.v21.resolved}</p> : <>
      {item.action && <p>{item.action.verb} · {item.action.target}<br />{item.action.summary}</p>}
      {item.preview?.type === 'text' && <button className={s.preview} onClick={open}><span>{item.preview.content}</span><small>{!connector && item.preview.editable ? 'Revisar y editar' : 'Ver completo'} ↗</small></button>}
      {!connector && item.preview?.type === 'image' && /^(?:https:\/\/|\/(?!\/))/i.test(item.preview.href) && <button className={s.image} onClick={open}><img src={item.preview.href} alt="Vista previa" loading="lazy" /></button>}
      {card.preview?.type === 'text' && !item.preview && <p>{card.preview.text}</p>}
      {state === 'error' && <p role="status">{copy.v21.failed}</p>}
      <div className={s.actions}>{connector ? <button className={s.primary} onClick={open}>Revisar acción</button> : <>{primary.map(action => <button key={action.id} className={s.primary}
        disabled={state === 'sending' || action.effect === 'resolve' && action.id !== 'reject' && !safe}
        onClick={() => action.effect !== 'resolve' || item.preview?.type === 'text' && item.preview.editable ? open() : void resolve(action.id)}>{action.label}</button>)}
        <button className={s.secondary} disabled={state === 'sending'} onClick={() => void resolve('pause')}>{copy.v21.nowNot}</button></>}
      </div>
    </>}
  </article>
}
