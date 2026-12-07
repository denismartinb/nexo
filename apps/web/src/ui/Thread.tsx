import { useLayoutEffect, useRef } from 'react'
import type { Mission, ModelCatalog } from '../mission-types'
import type { ParticleZState } from './ParticleZ'
import { MissionBlock, resultText, type MissionActions } from './MissionBlock'
import s from './Thread.module.css'

export function Thread({ mission, models, state, actions, loading }: {
  mission?: Mission; models?: ModelCatalog; state: ParticleZState; actions: MissionActions; loading: boolean;
}) {
  const scroll = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const layout = useRef({ height: 0, content: 0 })
  const seenUserTurns = useRef(0)
  // Heartbeats and progress events are not messages. They must not pull the
  // reader down or cause a painted frame at the previous scroll position.
  const tail = mission?.chat.at(-1)
  const userTurns = mission?.chat.filter(message => message.role === 'user').length ?? 0
  const signature = mission && `${mission.id}:${mission.chat.length}:${tail?.text.length ?? 0}:${!!resultText(mission)}:${mission.decisions.map(decision => decision.id + decision.choice).join(',')}:${mission.block?.kind ?? ''}`
  useLayoutEffect(() => {
    const element = scroll.current
    if (!element) return
    const observer = new ResizeObserver(() => {
      layout.current = { height: element.clientHeight, content: element.scrollHeight }
      if (follow.current) element.scrollTop = element.scrollHeight
    })
    observer.observe(element)
    if (element.firstElementChild) observer.observe(element.firstElementChild)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const element = scroll.current
    if (!element) return
    if (userTurns > seenUserTurns.current) follow.current = true
    seenUserTurns.current = userTurns
    if (follow.current) element.scrollTop = element.scrollHeight
  }, [signature, userTurns])
  return <div className={s.thread} ref={scroll} aria-label="Chat de esta misión" onScroll={event => {
    const element = event.currentTarget
    const atEnd = element.scrollHeight - element.clientHeight - element.scrollTop < 32
    // A queued scroll may arrive after the composer resized but before its
    // ResizeObserver. That is layout movement, not the reader leaving the end.
    if (atEnd || layout.current.height === element.clientHeight && layout.current.content === element.scrollHeight) follow.current = atEnd
  }}><div className={s.threadInner}>
    <h2 className="sr-only">Conversación</h2>
    {loading ? <p role="status">Abriendo tu conversación…</p> : mission && <MissionBlock mission={mission} models={models} last state={state} actions={actions} />}
  </div></div>
}
