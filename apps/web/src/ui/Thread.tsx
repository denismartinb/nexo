import { useEffect, useRef } from 'react'
import type { Mission } from '../mission-types'
import type { ParticleZState } from './ParticleZ'
import { MissionBlock, type MissionActions } from './MissionBlock'
import { copy } from '../copy/es'
import s from './Thread.module.css'

export function Thread({ missions, selected, state, actions, loading, more, loadingMore, loadMore }: {
  missions: Mission[]; selected?: string; state: ParticleZState; actions: MissionActions; loading: boolean;
  more: boolean; loadingMore: boolean; loadMore: () => Promise<unknown>;
}) {
  const scroll = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const previousHeight = useRef<number | null>(null)
  const scrolledTo = useRef<string | undefined>(undefined)
  const signature = missions.map(mission => mission.id + ':' + mission.events.length + ':' + mission.state).join(',')
  useEffect(() => {
    const element = scroll.current
    if (!element) return
    if (previousHeight.current !== null) { element.scrollTop += element.scrollHeight - previousHeight.current; previousHeight.current = null }
    else if (follow.current) element.scrollTop = element.scrollHeight
  }, [signature])
  useEffect(() => {
    if (!selected) { scrolledTo.current = undefined; return }
    if (scrolledTo.current === selected) return
    const element = document.getElementById('mission-' + selected)
    if (element) {
      element.scrollIntoView({ block: 'start', behavior: 'instant' }); scrolledTo.current = selected
      const container = scroll.current
      follow.current = !!container && container.scrollHeight - container.clientHeight - container.scrollTop < 160
    }
  }, [selected, missions.length])
  return <div className={s.thread} ref={scroll} aria-label="Conversación con Nexo" onScroll={event => {
    const element = event.currentTarget; follow.current = element.scrollHeight - element.clientHeight - element.scrollTop < 160
  }}><div className={s.threadInner}>
    <h2 className="sr-only">Conversación</h2>
    {more && <button className={s.older} disabled={loadingMore} onClick={() => {
      previousHeight.current = scroll.current?.scrollHeight ?? null; follow.current = false; void loadMore()
    }}>{loadingMore ? 'Cargando…' : 'Ver encargos anteriores'}</button>}
    {loading ? <p role="status">Abriendo tu conversación…</p> : !missions.length ? <p className={s.empty}>{copy.emptyChat}</p> : missions.map((mission, index) =>
      <MissionBlock key={mission.id} mission={mission} last={index === missions.length - 1} state={state} actions={actions} />)}
  </div></div>
}
