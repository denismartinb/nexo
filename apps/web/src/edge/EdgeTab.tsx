import { useEffect, useRef, useState } from 'react'
import { CircleAlert, Layers2 } from 'lucide-react'
import { edgeNow, type EdgeItem } from '@nexo/contracts/v21'
import { needsYou } from '../brisa/mission-list'
import type { Mission } from '../mission-types'
import s from './EdgeTab.module.css'

function progress(mission: Mission) {
  const steps = mission.threadPlan?.steps.map(step => step.state) ?? Object.values(mission.steps).map(step => step.state)
  return { total: steps.filter(state => state !== 'skipped').length, done: steps.filter(state => state === 'done').length }
}

export function EdgeTab({ missions, route, open }: { missions: Mission[]; route: string; open: (id: string) => void }) {
  const [selected, setSelected] = useState<string>()
  const tab = useRef<HTMLElement>(null)
  const rings: Extract<EdgeItem, { kind: 'missions' }>['rings'] = [...missions]
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .flatMap(mission => {
      const waiting = mission.state === 'waiting' && needsYou(mission)
      if (!waiting && mission.state !== 'running' && mission.state !== 'queued') return []
      const { done, total } = progress(mission)
      return [{ missionId: mission.id, label: mission.goal, pct: total ? done / total * 100 : 0, waiting,
        icon: 'web', activity: waiting ? 'blocked' : 'working' }]
    })
  const item = edgeNow({ running: rings, route })
  const visible = item?.kind === 'missions' ? item.rings : item?.kind === 'dot' ? rings.filter(ring => ring.waiting) : []
  useEffect(() => {
    if (!selected) return
    const close = (event: PointerEvent) => {
      if (event.target instanceof Node && !tab.current?.contains(event.target)) setSelected(undefined)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      tab.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus()
      setSelected(undefined)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [selected])
  if (!visible.length) return null
  return <section className={s.tab} ref={tab} aria-label="Actividad de Nexo" data-dot={item?.kind === 'dot'}>
    {(item?.kind === 'dot' ? visible.slice(0, 1) : visible).map(ring => {
      const mission = missions.find(mission => mission.id === ring.missionId)!
      const { done, total } = progress(mission)
      const status = mission.f1?.statusPhrase ?? (ring.waiting ? 'Necesita tu OK' : mission.state === 'queued' ? 'Preparando' : 'En curso')
      const label = total ? `${done} de ${total}` : undefined
      return <div className={s.entry} key={mission.id}>
        <button type="button" className={s.ring} aria-label={[ring.label, label, status].filter(Boolean).join(', ')}
          aria-expanded={selected === mission.id} onClick={() => setSelected(selected === mission.id ? undefined : mission.id)}>
          {ring.waiting ? <span className={s.dot} /> : <>
            <span className={s.dial} aria-hidden="true"><svg viewBox="0 0 46 46">
              <circle cx="23" cy="23" r="19" />{ring.pct > 0 && <circle cx="23" cy="23" r="19" pathLength="100" strokeDasharray={`${ring.pct} 100`} />}
            </svg><Layers2 size={17} /></span>
            <span>{total ? `${done}/${total}` : 'En curso'}</span>
          </>}
        </button>
        {selected === mission.id && <div className={s.bubble} role="dialog" aria-label={ring.label}>
          <strong>{ring.label}</strong>
          {label && <><small>{label}</small><progress aria-label="Progreso de la misión" value={done} max={total} /></>}
          <p>{status}</p>
          {ring.waiting && visible.length > 1 ? visible.map(entry =>
            <button type="button" key={entry.missionId} onClick={() => open(entry.missionId)}>{entry.label} ›</button>) :
            <button type="button" onClick={() => open(mission.id)}>{ring.waiting ? 'Revisar en la misión' : 'Abrir la misión'} ›</button>}
        </div>}
      </div>
    })}
  </section>
}
