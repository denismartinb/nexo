import { ChevronRight } from 'lucide-react'
import { useEffect,useState } from 'react'
import type { Agenda,Rule } from './live-automations'

export function LocalAgenda({ pending, runningCount, missionCount, agenda, rules, navigate }: {
  pending: number; runningCount: number; missionCount: number; agenda: Agenda; rules: Rule[]
  navigate(page: 'inicio' | 'mision' | 'atencion' | 'automatizaciones' | 'actividad' | 'ajustes'): void
}) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const dateLabel = now.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })
  const dayCount = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const offset = (new Date(now.getFullYear(), now.getMonth(), 1).getDay() + 6) % 7
  const calendar = Array.from({ length: Math.ceil((offset + dayCount) / 7) * 7 }, (_, index) => index - offset + 1)
  const activeRules = rules.filter(rule => rule.active)
  const scheduled = agenda.next.length
  const time = now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
  const status = pending ? 'Esperando tu decisión' : runningCount ? `${runningCount} en curso` : 'Todo al día'
  return <aside className="nx-home-rail" aria-label="Agenda y hora local">
    <section className="nx-rail-card nx-agenda">
      <h2>Agenda</h2>
      <a className={pending ? 'is-pending' : ''} href="/atencion" onClick={event => { event.preventDefault(); (() => navigate('atencion'))() }}><span>Necesita tu atención</span><strong className={pending ? 'is-amber' : ''}>{pending}</strong><ChevronRight size={16} /></a>
      <a href="/automatizaciones" onClick={event => { event.preventDefault(); (() => navigate('automatizaciones'))() }}><span>Programadas</span><strong>{scheduled}</strong><ChevronRight size={16} /></a>
      <a href="/mision" onClick={event => { event.preventDefault(); (() => navigate('mision'))() }}><span>Todas las misiones</span><strong>{missionCount}</strong><ChevronRight size={16} /></a>
    </section>
    <section className="nx-rail-card nx-clock" aria-label="Hora local">
      <h2>Hora local</h2>
      <div className="nx-clock-face" aria-hidden="true"><span className="nx-clock-hour" style={{ transform: `rotate(${((now.getHours() % 12) + now.getMinutes() / 60) * 30}deg)` }} />
        <span className="nx-clock-minute" style={{ transform: `rotate(${now.getMinutes() * 6}deg)` }} /><i /></div>
      <time dateTime={now.toISOString()}>{time}</time><small>{dateLabel}</small>
    </section>
    <section className="nx-rail-card nx-calendar">
      <h2>{now.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })}</h2>
      <div className="nx-calendar-grid" role="group" aria-label="Calendario del mes">
        {['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((day, index) => <span aria-hidden="true" key={day + index}>{day}</span>)}
        {calendar.map((day, index) => day > 0 && day <= dayCount
          ? <span aria-current={day === now.getDate() ? 'date' : undefined} aria-label={`${day} de ${now.toLocaleDateString('es-ES', { month: 'long' })}`} key={index}>{day}</span>
          : <span aria-hidden="true" key={index} />)}
      </div>
      <div className="nx-schedules">
        <h3>Horarios activos <span className="nx-count">{activeRules.length}</span></h3>
        {activeRules.length ? activeRules.slice(0, 3).map(rule => <button key={rule.id} onClick={() => navigate('automatizaciones')}>
          <strong>{rule.title}</strong><small>{rule.trigger.kind === 'schedule' ? `Cada ${rule.trigger.everyMinutes} min` : rule.trigger.kind === 'monitor' ? 'Monitor activo' : 'Webhook activo'}</small>
        </button>) : <p className="nx-empty">No hay horarios activos.</p>}
      </div>
    </section>
  </aside>
}
