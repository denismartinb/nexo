import type { Observation } from '../live-automations'
import s from './DaySection.module.css'

const number = new Intl.NumberFormat('es-ES', { maximumSignificantDigits: 12 })
const date = new Intl.DateTimeFormat('es-ES', { dateStyle: 'short', timeStyle: 'short' })

export function TopicObservation({ observations, html, chart }: { observations?: Observation[]; html: boolean; chart?: 'mobile' | 'desktop' }) {
  const latest = observations?.at(-1)
  if (!latest || !observations) return chart ? null : <p>Todavía no hay datos observados.</p>
  const values = observations.map(item => item.value)
  const numeric = values.every(value => typeof value === 'number')
  const binary = values.every(value => typeof value === 'boolean')
  const series = numeric || binary ? values.map(Number) : []
  const scale = Math.max(1, ...series.map(Math.abs))
  const normalized = series.map(value => value / scale)
  const low = Math.min(...normalized), high = Math.max(...normalized)
  const proportional = chart && low >= 0 && high > 0
  const chartWidth = chart === 'desktop' ? 210 : chart === 'mobile' ? 200 : 120
  const chartHeight = chart === 'desktop' ? 70 : chart === 'mobile' ? 44 : 40
  const gap = chart === 'desktop' ? 4 : chart === 'mobile' ? 3 : 2
  const barWidth = (chartWidth + (chart ? gap : 0)) / normalized.length
  const before = observations.at(-2)
  const label = typeof latest.value === 'number' ? number.format(latest.value)
    : typeof latest.value === 'boolean' ? html ? latest.value ? 'Texto encontrado' : 'Texto no encontrado' : latest.value ? 'Sí' : 'No' : latest.value
  const trend = before && (latest.value === before.value ? 'Sin cambio'
    : typeof latest.value === 'number' && typeof before.value === 'number' ? latest.value > before.value ? 'Sube' : 'Baja' : 'Cambio detectado')
  return <div className={s.observation}>
    {!chart && <p><strong>Último dato: {label}</strong> · <time dateTime={new Date(latest.at).toISOString()}>{date.format(latest.at)}</time></p>}
    {series.length >= 2 && (chart === 'desktop' && proportional ? <div className={s.topicBars} role="img" aria-label="Tendencia de las últimas observaciones">
      {normalized.map((value, i) => <span key={i} style={{ height: Math.round(value / high * 100) + '%' }} />)}
    </div> : <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} preserveAspectRatio="none" role="img" aria-label="Tendencia de las últimas observaciones">
      {normalized.map((value, i) => {
        if (proportional) {
          const height = Math.round(value / high * 100) * (chartHeight / 100)
          return <rect key={i} x={i * barWidth} y={chartHeight - height} width={Math.max(.5, barWidth - gap)} height={height} rx={chart === 'desktop' ? 3 : 2} fill="currentColor" />
        }
        const height = high === low ? 20 : 8 + (value - low) * 32 / (high - low)
        return <rect key={i} x={i * barWidth} y={chartHeight - height} width={Math.max(.5, barWidth - gap)} height={height} rx={1.5} fill="currentColor" />
      })}
    </svg>)}
    {!chart && trend && <p>{trend} respecto a la observación anterior.</p>}
  </div>
}
