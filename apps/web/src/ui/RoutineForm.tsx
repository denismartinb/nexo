import type { FormEvent } from 'react'
import type { Rule } from '../live-automations'

const days = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
export type RoutineInput = { title: string; instruction: string; timezone?: string; trigger: { kind: 'cron'; expression: string } }
export type EditableRoutine = Rule & { instruction?: string; timezone?: string }
export const simpleSchedule = (rule?: EditableRoutine) => rule?.trigger.kind === 'cron'
  ? /^(\d{1,2}) (\d{1,2}) \* \* ([*0-7])$/.exec(rule.trigger.expression) : null

export function RoutineForm({ rule, busy, error, save, close }: {
  rule?: EditableRoutine; busy: boolean; error: string; save: (input: RoutineInput) => void; close: () => void;
}) {
  const schedule = simpleSchedule(rule)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const what = String(data.get('what') ?? '').trim()
    const [hour, minute] = String(data.get('time')).split(':')
    const day = days.indexOf(String(data.get('when')))
    if (what) save({ title: what.length > 55 ? what.slice(0, 55).replace(/\s+\S*$/, '') + '…' : what,
      instruction: what, ...(rule?.timezone ? { timezone: rule.timezone } : {}),
      trigger: { kind: 'cron', expression: `${Number(minute)} ${Number(hour)} * * ${day < 0 ? '*' : day}` } })
  }
  return <form className="surface stack" aria-label={rule ? 'Editar rutina' : 'Nueva rutina'} onSubmit={submit}>
    <label className="field">Qué hacer<input name="what" defaultValue={rule?.instruction ?? ''} required maxLength={600} /></label>
    <label className="field">Cuándo<select name="when" defaultValue={schedule && schedule[3] !== '*' ? days[Number(schedule[3]) % 7] : 'día'}>
      <option value="día">Todos los días</option>
      {days.map(day => <option key={day} value={day}>Cada {day}</option>)}
    </select></label>
    <label className="field">A qué hora<input name="time" type="time" required defaultValue={schedule ? schedule[2].padStart(2, '0') + ':' + schedule[1].padStart(2, '0') : '09:00'} /></label>
    {error && <p role="alert">{error}</p>}
    <div className="inline"><button className="button primary" disabled={busy}>{rule ? 'Guardar cambios' : 'Guardar rutina'}</button>
      <button className="button secondary" type="button" onClick={close}>Cancelar</button></div>
  </form>
}

export function RoutineConfirmation({ rule, edit }: { rule: Rule; edit?: () => void }) {
  return <section className="surface stack" aria-label="Rutina guardada">
    <p role="status"><strong>Rutina guardada: {rule.title}.</strong>{rule.humanSchedule && <> {rule.humanSchedule}.</>} Podrás ver sus resultados en el historial de la rutina.</p>
    {edit && <button className="button secondary" onClick={edit}>Editar rutina</button>}
  </section>
}
