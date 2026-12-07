import { Check, Circle, LoaderCircle } from 'lucide-react'
import type { Mission } from '../mission-types'
import { activeNodes } from '../mission-utils'
import s from './MissionProgress.module.css'

const labels = { queued: 'En cola', running: 'En curso', done: 'Hecho', waiting: 'Necesita tu OK', rejected: 'No autorizado', failed: 'Incompleto' }
const states = { queued: 'Preparando', running: 'Trabajando', waiting: 'En espera', paused: 'En pausa', completed: 'Terminado', failed: 'No completado', cancelled: 'Cancelado' }

export function MissionProgress({ mission, description, cancel, busy, onToggle }: { mission: Mission; description: string; cancel?: () => void; busy: boolean; onToggle: (open: boolean) => void }) {
  const nodes = activeNodes(mission)
  const done = nodes.filter(node => mission.steps[node.id]?.state === 'done').length
  return <details className={s.details} onToggle={event => onToggle(event.currentTarget.open)}><summary>Ver progreso</summary>
    <section className={s.card} aria-label="Progreso del encargo">
      <header><strong>{states[mission.state]}{nodes.length > 0 && ` · ${done} de ${nodes.length} pasos`}</strong></header>
      {(!nodes.length || mission.state === 'completed') && <p>{description}</p>}
      {!!nodes.length && <><progress className={s.bar} aria-label="Pasos terminados" max={nodes.length} value={done} />
        <ol aria-label="Pasos del encargo">{nodes.map(node => {
          const stored = mission.steps[node.id]?.state ?? 'queued'
          const step = stored === 'queued' && mission.activity?.stepIds.includes(node.id) ? 'running' : stored
          const Icon = step === 'done' ? Check : step === 'running' ? LoaderCircle : Circle
          return <li key={node.id}><Icon aria-hidden="true" className={step === 'running' ? s.spinning : undefined} size={16} />
            <div><span>{node.title}</span><small>{labels[step]}</small></div></li>
        })}</ol></>}
      {(mission.model || cancel) && <footer>{mission.model && <span className={s.model}>Modelo: {mission.model}</span>}
        {cancel && <button className="button secondary" disabled={busy} onClick={cancel}>Cancelar tarea</button>}</footer>}
    </section>
  </details>
}
