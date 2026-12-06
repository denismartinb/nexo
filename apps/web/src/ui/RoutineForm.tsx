import type { FormEvent } from 'react'
import type { Rule } from '../live-automations'

const days = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']

export function RoutineForm({ rule, busy, error, save, close }: {
  rule?: Rule; busy: boolean; error: string; save: (text: string) => void; close: () => void;
}) {
  const next = rule?.nextAt ? new Date(rule.nextAt) : undefined
  const weekly = rule?.trigger.kind === 'schedule' && rule.trigger.everyMinutes === 10080
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const what = String(data.get('what') ?? '').trim()
    if (what) save(`Cada ${data.get('when')} a las ${data.get('time')}, ${what}`)
  }
  return <form className="surface stack" aria-label={rule ? 'Editar rutina' : 'Nueva rutina'} onSubmit={submit}>
    <label className="field">Qué hacer<input name="what" defaultValue={rule?.action.kind === 'notice' ? rule.action.text : ''} required maxLength={600} /></label>
    <label className="field">Cuándo<select name="when" defaultValue={weekly && next ? days[next.getDay()] : 'día'}>
      <option value="día">Todos los días</option>
      {days.map(day => <option key={day} value={day}>Cada {day}</option>)}
    </select></label>
    <label className="field">A qué hora<input name="time" type="time" required defaultValue={next?.toTimeString().slice(0, 5) ?? '09:00'} /></label>
    {error && <p role="alert">{error}</p>}
    <div className="inline"><button className="button primary" disabled={busy}>{rule ? 'Guardar cambios' : 'Guardar rutina'}</button>
      <button className="button secondary" type="button" onClick={close}>Cancelar</button></div>
  </form>
}

export function RoutineConfirmation({ rule, edit }: { rule: Rule; edit?: () => void }) {
  const next = rule.nextAt ? new Date(rule.nextAt) : undefined
  const weekly = rule.trigger.kind === 'schedule' && rule.trigger.everyMinutes === 10080
  return <section className="surface stack" aria-label="Rutina guardada">
    <p role="status"><strong>Rutina guardada: {rule.title}.</strong>{next && <> {weekly ? 'Cada ' + days[next.getDay()] : 'Todos los días'} a las {next.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}. Te dejaré un aviso en el historial de esta rutina.</>}</p>
    {edit && <button className="button secondary" onClick={edit}>Editar rutina</button>}
  </section>
}
