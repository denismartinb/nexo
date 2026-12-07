import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Layers2 } from 'lucide-react'
import { edgeNow, type EdgeItem } from '@nexo/contracts/v21'
import { needsYou } from '../brisa/mission-list'
import type { UserStreamEvent } from '@nexo/contracts'
import type { Mission } from '../mission-types'
import { edgeReservation } from '../brisa/approval'
import s from './EdgeTab.module.css'

function progress(mission: Mission) {
  const steps = mission.threadPlan?.steps.map(step => step.state) ?? Object.values(mission.steps).map(step => step.state)
  return { total: steps.filter(state => state !== 'skipped').length, done: steps.filter(state => state === 'done').length }
}

export function EdgeTab({ missions, route, open, pause, reserve, busy, mode, flash, openRoutine }: {
  missions: Mission[]; route: string; open: (id: string) => void; pause: (id: string) => void;
  reserve: (id: string) => void; busy: boolean; mode: () => void;
  flash?: Extract<UserStreamEvent, { type: 'edge.flash' }>; openRoutine: (id: string) => void;
}) {
  const [selected, setSelected] = useState<string>()
  const [hidden, setHidden] = useState(false)
  const [dismissed, dismiss] = useState<string>()
  const tab = useRef<HTMLElement>(null)
  const home = route === '/' ? s.home : ''
  const gesture = useRef<{ id: number; x: number; y: number } | undefined>(undefined)
  const rings: Extract<EdgeItem, { kind: 'missions' }>['rings'] = [...missions]
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .flatMap(mission => {
      const waiting = mission.state === 'waiting' && needsYou(mission)
      if (!waiting && mission.state !== 'running' && mission.state !== 'queued') return []
      const { done, total } = progress(mission)
      return [{ missionId: mission.id, label: mission.goal, pct: total ? done / total * 100 : 0, waiting,
        icon: 'web', activity: waiting ? 'blocked' : 'working' }]
    })
  const flashing = flash && dismissed !== flash.id && flash.expiresAt > Date.now() ? flash : undefined
  useEffect(() => {
    if (!flashing) return
    const timer = setTimeout(() => dismiss(flashing.id), Math.max(0, flashing.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [flashing])
  const item = edgeNow({ running: rings, route, flash: flashing?.item })
  const visible = item?.kind === 'missions' ? item.rings : item?.kind === 'dot' ? rings.filter(ring => ring.waiting) : []
  const activityKey = visible.map(({ missionId, pct, waiting }) => {
    const { f1 } = missions.find(mission => mission.id === missionId)!
    return [missionId, pct, waiting, f1?.statusPhrase, f1?.attention.map(item => item.id).join(',')].join(':')
  }).join('|')
  useEffect(() => { setHidden(false) }, [activityKey])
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
  function startGesture(event: ReactPointerEvent<HTMLElement>) {
    const target = event.target as Element
    if (!event.isPrimary || event.button !== 0 || target.closest('[role="dialog"]')) return
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
    target.setPointerCapture(event.pointerId)
  }
  function endGesture(event: ReactPointerEvent<HTMLElement>) {
    const start = gesture.current
    gesture.current = undefined
    if (start?.id !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = Math.abs(event.clientY - start.y)
    if (dx <= -40 && -dx > dy) mode()
    if (dx >= (item?.kind === 'dot' ? 12 : 32) && dx > dy) {
      setSelected(undefined)
      setHidden(true)
    }
  }
  if (item?.kind === 'flash') return <section className={`${s.tab} ${s.flash} ${home}`} aria-label="Actividad de Nexo">
    <div aria-live="polite"><button type="button" onClick={() => { dismiss(flashing?.id); openRoutine(item.routineId) }}>
      <span>{item.text}</span>{item.delta && <small data-tone={item.tone}>{item.delta}</small>}<b>{item.badge}</b>
    </button></div>
  </section>
  if (!visible.length) return null
  if (hidden) return <section className={`${s.handle} ${home}`} aria-label="Actividad de Nexo">
    <button type="button" aria-label="Volver a mostrar la actividad de Nexo" onClick={() => setHidden(false)} />
  </section>
  return <section className={`${s.tab} ${home}`} ref={tab} aria-label="Actividad de Nexo" data-dot={item?.kind === 'dot'}
    onPointerDown={startGesture} onPointerUp={endGesture} onPointerCancel={() => { gesture.current = undefined }}>
    {(item?.kind === 'dot' ? visible.slice(0, 1) : visible).map(ring => {
      const mission = missions.find(mission => mission.id === ring.missionId)!
      const { done, total } = progress(mission)
      const status = mission.f1?.statusPhrase ?? (ring.waiting ? 'Necesita tu OK' : mission.state === 'queued' ? 'Preparando' : 'En curso')
      const label = total ? `${done} de ${total}` : undefined
      const pending = ring.waiting ? mission.f1?.attention.filter(item => item.state === 'open') ?? [] : []
      const attention = pending[0]
      const canPause = !!attention && pending.length === 1 && attention.kind !== 'credential' && !mission.readOnly
      const reservation = canPause ? edgeReservation(attention) : undefined
      return <div className={s.entry} key={mission.id}>
        <button type="button" className={s.ring} aria-label={[ring.label, total ? `${done}/${total}` : undefined, status].filter(Boolean).join(', ')}
          aria-expanded={selected === mission.id} onClick={() => setSelected(selected === mission.id ? undefined : mission.id)}>
          {ring.waiting ? <span className={s.dot} /> : <>
            <span className={s.dial} aria-hidden="true"><svg viewBox="0 0 46 46">
              <circle cx="23" cy="23" r="19" />{ring.pct > 0 && <circle cx="23" cy="23" r="19" pathLength="100" strokeDasharray={`${ring.pct} 100`} />}
            </svg><Layers2 size={17} /></span>
            <span aria-hidden={total ? true : undefined}>{total ? `${done}/${total}` : 'En curso'}</span>
          </>}
        </button>
        {selected === mission.id && <div className={s.bubble} role="dialog" aria-label={ring.label}>
          <strong>{ring.label}</strong>
          {label && <><small>{label}</small><progress aria-label="Progreso de la misión" value={done} max={total} /></>}
          <p>{status}</p>
          {ring.waiting && <div className={s.attention}>
            <p>{attention?.title ?? mission.decisions.find(item => !item.choice)?.question ?? 'Necesito tu respuesta'}</p>
            {reservation && <dl className={s.reservation}><dt>Acción</dt><dd>{reservation.action}</dd>
              <dt>Destino</dt><dd>{reservation.target}</dd>
              {reservation.fields.map((field, index) => <div key={index}><dt>{field.name}</dt><dd>{field.value}</dd></div>)}
            </dl>}
            <div className={s.actions}>
              {canPause && <button type="button" disabled={busy} onClick={() => pause(attention.id)}>Ahora no</button>}
              {reservation ? <button type="button" disabled={busy} onClick={() => reserve(attention.id)}>Reservar</button>
                : <button type="button" aria-label="Revisar en la misión" onClick={() => open(mission.id)}>Revisar ›</button>}
            </div>
          </div>}
          {ring.waiting ? visible.filter(entry => entry.missionId !== mission.id).map(entry =>
            <button type="button" key={entry.missionId} onClick={() => open(entry.missionId)}>{entry.label} ›</button>) :
            <button type="button" onClick={() => open(mission.id)}>Abrir la misión ›</button>}
        </div>}
      </div>
    })}
  </section>
}
