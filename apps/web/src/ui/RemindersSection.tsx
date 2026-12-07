import { useId } from 'react'
import { copy } from '../copy/es'
import type { Reminder } from '../live-automations'
import { reminderWidget } from '../reminder-widget'
import s from './RemindersSection.module.css'

export function RemindersSection({ reminders, updating, open, openRoutine }: {
  reminders: Reminder[]; updating?: boolean; open: (id: string) => void; openRoutine: (id: string) => void;
}) {
  const heading = useId()
  return <section className={s.reminders} aria-labelledby={heading}>
    <header><h2 id={heading}>{copy.reminders}</h2><small>{reminders.length}</small></header>
    {updating && <p className={s.empty} role="status">Actualizando tus recordatorios…</p>}
    {!reminders.length ? !updating && <p className={s.empty}>{copy.emptyReminders}</p> : <ul>{reminders.map(reminder => {
      const widget = reminderWidget(reminder.title, reminder.preview)
      return <li key={reminder.ruleId}><button onClick={() => reminder.artifactId?window.location.assign('/artifact/'+reminder.artifactId):reminder.missionId ? open(reminder.missionId) : openRoutine(reminder.ruleId)}>
        <span className={s.title}>{widget.title}<span aria-hidden="true">↗</span></span>
        {widget.metrics.length ? <span className={s.metrics}>{widget.metrics.map(metric =>
          <span className={s.metric} key={metric.label}><strong>{metric.value}</strong><span>{metric.label}</span></span>)}</span> :
          <span className={s.preview}>{widget.text}</span>}
        <span className={s.footer}><time dateTime={new Date(reminder.at).toISOString()}>{new Date(reminder.at).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })}</time><span className={s.action}>Ver detalle</span></span>
      </button></li>
    })}</ul>}
  </section>
}
