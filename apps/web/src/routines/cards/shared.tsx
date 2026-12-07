import s from './cards.module.css'

export function Value({ value, delta }: { value: string; delta?: string }) {
  return <div className={s.value}><strong>{value}</strong>{delta && <small>{delta}</small>}</div>
}

export function Trend({ points }: { points: number[] }) {
  const low = Math.min(...points), high = Math.max(...points)
  const range = high === low ? 1 : high - low
  const segments = points.map((point, i) => [i * 220 / (points.length - 1), 34 - (point - low) / range * 27].join(',')).join(' ')
  return <svg className={s.trend} viewBox="0 0 220 38" preserveAspectRatio="none" role="img"
    aria-label={'Tendencia: ' + points.map(point => point.toLocaleString('es-ES')).join(', ')}>
    <polyline points={segments} />
  </svg>
}
