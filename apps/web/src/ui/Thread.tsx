import { useEffect, useRef } from 'react'
import type { Mission } from '../mission-types'
import type { ParticleZState } from './ParticleZ'
import { MissionBlock, type MissionActions } from './MissionBlock'
import s from './Thread.module.css'

export function Thread({ mission, state, actions, loading }: {
  mission?: Mission; state: ParticleZState; actions: MissionActions; loading: boolean;
}) {
  const scroll = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const signature = mission && `${mission.id}:${mission.events.length}:${mission.chat.length}:${mission.state}`
  useEffect(() => {
    const element = scroll.current
    if (!element) return
    if (follow.current) element.scrollTop = element.scrollHeight
  }, [signature])
  return <div className={s.thread} ref={scroll} aria-label="Chat de esta misión" onScroll={event => {
    const element = event.currentTarget; follow.current = element.scrollHeight - element.clientHeight - element.scrollTop < 160
  }}><div className={s.threadInner}>
    <h2 className="sr-only">Conversación</h2>
    {loading ? <p role="status">Abriendo tu conversación…</p> : mission && <MissionBlock mission={mission} last state={state} actions={actions} />}
  </div></div>
}
