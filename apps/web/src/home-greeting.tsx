import { useEffect,useState } from 'react'
import { OrbGlyph } from './orb-glyph'

export function HomeGreeting({ pending, runningCount }: { pending: number; runningCount: number }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const hour = now.getHours()
  const greeting = hour < 12 ? 'Buenos días' : hour < 19 ? 'Buenas tardes' : 'Buenas noches'
  const date = now.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })
  const status = pending ? 'Esperando tu decisión' : runningCount ? `${runningCount} en curso` : 'Todo al día'
  return <header className="nx-greeting">
    <OrbGlyph large animated />
    <div><p className="nx-date-line">{date.charAt(0).toUpperCase() + date.slice(1)} <span className="nx-date-status">· {status}</span></p>
      <h1><span className="nx-greeting-hello">{greeting}</span><span className="nx-greeting-rest">. ¿Qué quieres conseguir?</span></h1>
      <p className="nx-mobile-status">{status}</p></div>
  </header>
}
