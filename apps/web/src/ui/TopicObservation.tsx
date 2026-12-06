import type { Observation } from '../live-automations'
import s from './DaySection.module.css'

const number = new Intl.NumberFormat('es-ES', { maximumSignificantDigits: 12 })
const date = new Intl.DateTimeFormat('es-ES', { dateStyle: 'short', timeStyle: 'short' })

export function TopicObservation({ observations, html, compact = false }: { observations?: Observation[]; html: boolean; compact?: boolean }) {
  const latest = observations?.at(-1)
  if (!latest || !observations) return compact ? null : <p>Todavía no hay datos observados.</p>
  const values = observations.map(item => item.value)
  const numeric = values.every(value => typeof value === 'number')
  const binary = values.every(value => typeof value === 'boolean')
  const series = numeric || binary ? values.map(Number) : []
  const scale = Math.max(1, ...series.map(Math.abs))
  const normalized = series.map(value => value / scale)
  const low = Math.min(...normalized), high = Math.max(...normalized)
  const proportional = compact && low >= 0 && high > 0
  const chartWidth = compact ? 170 : 120
  const gap = compact ? 3 : 2
  const barWidth = (chartWidth + (compact ? gap : 0)) / normalized.length
  const before = observations.at(-2)
  const label = typeof latest.value === 'number' ? number.format(latest.value)
    : typeof latest.value === 'boolean' ? html ? latest.value ? 'Texto encontrado' : 'Texto no encontrado' : latest.value ? 'Sí' : 'No' : latest.value
  const trend = before && (latest.value === before.value ? 'Sin cambio'
    : typeof latest.value === 'number' && typeof before.value === 'number' ? latest.value > before.value ? 'Sube' : 'Baja' : 'Cambio detectado')
  return <div className={s.observation}>
    {!compact && <p><strong>Último dato: {label}</strong> · <time dateTime={new Date(latest.at).toISOString()}>{date.format(latest.at)}</time></p>}
    {series.length >= 2 && <svg viewBox={`0 0 ${chartWidth} ${compact ? 44 : 40}`} preserveAspectRatio="none" role="img" aria-label="Tendencia de las últimas observaciones">
      {normalized.map((value, i) => {
        if (proportional) {
          const height = Math.round(value / high * 100) * .44
          return <rect key={i} x={i * barWidth} y={44 - height} width={Math.max(.5, barWidth - gap)} height={height} rx={2} fill="currentColor" />
        }
        const height = high === low ? 20 : 8 + (value - low) * 32 / (high - low)
        return <rect key={i} x={i * barWidth} y={(compact ? 44 : 40) - height} width={Math.max(.5, barWidth - gap)} height={height} rx={1.5} fill="currentColor" />
      })}
    </svg>}
    {!compact && trend && <p>{trend} respecto a la observación anterior.</p>}
  </div>
}
