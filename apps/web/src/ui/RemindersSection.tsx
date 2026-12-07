import { useId } from 'react'
import { copy } from '../copy/es'
import type { Reminder } from '../live-automations'
import s from './RemindersSection.module.css'

export function RemindersSection({ reminders, updating, open, openRoutine }: {
  reminders: Reminder[]; updating?: boolean; open: (id: string) => void; openRoutine: (id: string) => void;
}) {
  const heading = useId()
  return <section className={s.reminders} aria-labelledby={heading}>
    <header><h2 id={heading}>{copy.reminders}</h2><small>{reminders.length}</small></header>
    {updating && <p className={s.empty} role="status">Actualizando tus recordatorios…</p>}
    {!reminders.length ? !updating && <p className={s.empty}>{copy.emptyReminders}</p> : <ul>{reminders.map(reminder =>
      <li key={reminder.ruleId}><button onClick={() => reminder.missionId ? open(reminder.missionId) : openRoutine(reminder.ruleId)}>
        <span className={s.title}>{reminder.title}</span>
        <time dateTime={new Date(reminder.at).toISOString()}>{new Date(reminder.at).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })}</time>
        <span className={s.preview}>{reminder.preview}</span>
        <span className={s.action}>Ver recordatorio <span aria-hidden="true">↗</span></span>
      </button></li>)}</ul>}
  </section>
}
