import { useId } from 'react'
import { copy } from '../copy/es'
import type { insightSeries } from './insight-series'
import s from './InsightSummary.module.css'

const format = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 })
const percent = new Intl.NumberFormat('es-ES', { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' })
const date = new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeZone: 'UTC' })

export function InsightSummary({ series }: { series: NonNullable<ReturnType<typeof insightSeries>> }) {
  const id = useId()
  const { label, points, last, change, source } = series
  const min = Math.min(...points.map(point => point.value)), max = Math.max(...points.map(point => point.value))
  const firstDay = Date.parse(points[0].day), span = Date.parse(last.day) - firstDay
  const positions = points.map(point => [
    (Date.parse(point.day) - firstDay) / span * 560,
    150 - (max === min ? 0.5 : (point.value - min) / (max - min)) * 130,
  ])
  const line = positions.map(([x, y], i) => i ? `C${(positions[i - 1][0] + x) / 2} ${positions[i - 1][1]} ${(positions[i - 1][0] + x) / 2} ${y} ${x} ${y}` : `M${x} ${y}`).join(' ')
  return <div className={s.summary}>
    <div className={s.heading}><div><span>{label}</span><strong>{format.format(last.value)}{last.unit && ' ' + last.unit}</strong></div>
      {change !== undefined && <span className={s.change} aria-label={copy.insightChange}>{percent.format(change)}</span>}</div>
    <svg viewBox="-8 0 576 170" preserveAspectRatio="none" role="img" aria-label={copy.insightChart + ': ' + label}>
      <defs><linearGradient id={id} x2="0" y2="1"><stop className={s.top} /><stop offset="100%" className={s.end} /></linearGradient></defs>
      <path d={line + ' L560 170 L0 170 Z'} fill={`url(#${id})`} />
      <path d={line} className={s.line} />
      <circle cx="560" cy={positions[positions.length - 1][1]} r="5" className={s.dot} />
    </svg>
    <p><time dateTime={last.day}>{date.format(new Date(last.day))}</time>{source && <> · {copy.insightSource}: {source}</>}</p>
  </div>
}
