import { useState } from 'react'

type Point = { label: string; value: number }
export function DataTable({ points, title }: { points: Point[]; title: string }) {
  return <table className="nx-visually-hidden"><caption>{title}</caption><thead><tr><th scope="col">Dato</th><th scope="col">Valor</th></tr></thead><tbody>{points.map((p, i) => <tr key={i}><th scope="row">{p.label}</th><td>{p.value}</td></tr>)}</tbody></table>
}
export function LineChart({ points, title, unit = '' }: { points: Point[]; title: string; unit?: string }) {
  const [active, setActive] = useState<number>()
  const min = Math.min(0, ...points.map(p => p.value)), max = Math.max(1, ...points.map(p => p.value))
  const xy = (point: Point, i: number) => [20 + i / Math.max(1, points.length - 1) * 320, 140 - (point.value - min) / (max - min) * 120]
  const path = points.map((p, i) => (i ? 'L' : 'M') + xy(p, i).join(' ')).join(' ')
  return <figure className="nx-output-chart"><svg viewBox="0 0 360 175" role="img" aria-label={title}>
    {[20, 80, 140].map(y => <line className="nx-chart-guide" key={y} x1="20" x2="340" y1={y} y2={y} />)}
    <path className="nx-line-path" d={path} pathLength="1" fill="none" />
    {points.map((p, i) => { const [cx, cy] = xy(p, i); return <circle key={i} className="nx-chart-dot" cx={cx} cy={cy} r={active === i ? 6 : 4} tabIndex={0} aria-label={p.label + ': ' + p.value + unit} onFocus={() => setActive(i)} onPointerDown={() => setActive(i)} onPointerEnter={() => setActive(i)} /> })}
    <text x="20" y="168">{points[0].label}</text><text x="340" y="168" textAnchor="end">{points.at(-1)?.label}</text>
  </svg><figcaption aria-live="polite">{active !== undefined ? points[active].label + ' · ' + points[active].value.toLocaleString('es-ES') + ' ' + unit : 'Toca un punto para ver su valor'}</figcaption><DataTable points={points} title={title} /></figure>
}
export function DonutChart({ points, title, unit = '', onSelect }: { points: Point[]; title: string; unit?: string; onSelect?: (label: string) => void }) {
  const [active, setActive] = useState<number>()
  const total = points.reduce((sum, p) => sum + p.value, 0)
  let offset = 0
  return <figure className="nx-output-chart nx-donut"><svg viewBox="0 0 160 160" role="img" aria-label={title}>
    {points.map((p, i) => { const start = offset, length = total ? p.value / total * 100 : 0; offset += length; return <circle key={i} className={'nx-donut-part nx-series-' + i % 4} cx="80" cy="80" r="58" pathLength="100" fill="none" strokeWidth={active === i ? 23 : 18} strokeDasharray={`${length} ${100 - length}`} strokeDashoffset={-start} transform="rotate(-90 80 80)" /> })}
    <text x="80" y="79" textAnchor="middle" className="nx-chart-total">{(active === undefined ? total : points[active].value).toLocaleString('es-ES')}</text><text x="80" y="99" textAnchor="middle">{unit}</text>
  </svg><figcaption>{points.map((p, i) => <button key={i} aria-pressed={active === i} onClick={() => { setActive(i); onSelect?.(p.label) }}><i className={'nx-series-' + i % 4} />{p.label}<strong>{p.value.toLocaleString('es-ES')}</strong></button>)}</figcaption><DataTable points={points} title={title} /></figure>
}
