import type { Rule } from '../live-automations'
import { RoutineResult } from './cards/RoutineResult'

export function RoutineThreadCard({ rule, disabled, edit, toggle }: {
  rule?: Rule; disabled?: boolean; edit(): void; toggle(active: boolean): void
}) {
  if (!rule) return <p className="surface">Rutina no disponible</p>
  return <article className="surface stack" aria-label={rule.title}>
    <div className="card-top">
      <small>{rule.humanSchedule}</small>
      <button type="button" className="button secondary compact" role="switch" aria-checked={rule.active}
        aria-label={'Activar ' + rule.title} disabled={disabled} onClick={() => toggle(!rule.active)}>
        {rule.active ? 'Activa' : 'Pausada'}
      </button>
    </div>
    <h3>{rule.title}</h3>
    <RoutineResult display={rule.display} result={rule.lastDisplay} fallback={rule.lastNotice} />
    <p>{rule.action.kind === 'mission' ? rule.action.goal : rule.action.text}</p>
    {!disabled && <button className="button secondary compact" type="button" onClick={edit}>Editar rutina</button>}
    <details><summary>✓ La verás en Inicio, en Rutinas</summary><small>Puedes pausarla o editarla cuando quieras.</small></details>
  </article>
}
