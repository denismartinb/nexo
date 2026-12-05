import { CalendarDays, Clock3 } from 'lucide-react'
import type { Automation } from './simulation'

const weekdays = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']
const monthFormat = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' })
const dateFormat = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })
const timeFormat = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' })

export function Agenda({ clock, automations }: { clock: number; automations: Automation[] }) {
  const today = new Date(clock)
  const month = today.getMonth()
  const year = today.getFullYear()
  const offset = (new Date(year, month, 1).getDay() + 6) % 7
  const days = new Date(year, month + 1, 0).getDate()
  const rules = automations.filter(item => item.kind === 'Horario' && item.active)
  return <>
    <section className="clock-widget" aria-label="Hora local">
      <svg className="clock-face" viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="47" fill="none" stroke="currentColor" strokeOpacity=".12" />
        {Array.from({ length: 12 }, (_, hour) => <line key={hour} x1="50" y1="6" x2="50" y2={hour % 3 === 0 ? '12' : '9'} transform={`rotate(${hour * 30} 50 50)`} stroke="currentColor" />)}
        <line x1="50" y1="54" x2="50" y2="27" transform={`rotate(${(today.getHours() % 12) * 30 + today.getMinutes() * .5} 50 50)`} stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
        <line x1="50" y1="54" x2="50" y2="15" transform={`rotate(${today.getMinutes() * 6} 50 50)`} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="50" cy="50" r="3.4" fill="currentColor" />
      </svg>
      <div className="clock-readout">
        <div><Clock3 size={15} strokeWidth={1.65} /> Hora local</div>
        <time dateTime={today.toISOString()}>{timeFormat.format(today)}</time>
        <p>{dateFormat.format(today)}</p>
      </div>
    </section>
    <section className="calendar-widget">
      <div className="calendar-heading"><CalendarDays size={17} strokeWidth={1.65} /><h3>{monthFormat.format(today)}</h3></div>
      <table aria-label={'Calendario de ' + monthFormat.format(today)}>
        <thead><tr>{weekdays.map(day => <th scope="col" key={day}>{day}</th>)}</tr></thead>
        <tbody>{Array.from({ length: Math.ceil((offset + days) / 7) }, (_, week) => <tr key={week}>{weekdays.map((day, column) => {
          const number = week * 7 + column + 1 - offset
          return <td key={day}>{number > 0 && number <= days && <span aria-current={number === today.getDate() ? 'date' : undefined}>{number}</span>}</td>
        })}</tr>)}</tbody>
      </table>
    </section>
    <section className="agenda-rules">
      <h3>Horarios activos <span className="badge">{rules.length}</span></h3>
      {rules.length ? <ul>{rules.map(rule => <li key={rule.id}><strong>{rule.title}</strong><small>{rule.source}</small></li>)}</ul> : <p>No hay horarios activos.</p>}
    </section>
  </>
}
