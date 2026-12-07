import type { SheetChart, SheetTab } from '../../../../packages/contracts/src/editing'
import { columnName, parseA1, SheetEngine } from '../../../../packages/sheet/src/index'
import { DonutChart, LineChart } from '../outputs/Charts'
import '../outputs/outputs.css'

export function SheetCharts({ charts, tabs }: { charts: SheetChart[]; tabs: SheetTab[] }) {
  const engine = new SheetEngine(tabs)
  return <div className="nx-sheet-charts">{charts.map((chart, index) => {
    const tab = tabs.find(tab => tab.id === chart.tab)
    if (!tab) return null
    const [a, b = a] = chart.range.split(':'), first = parseA1(a), last = parseA1(b), points: { label: string; value: number }[] = []
    for (let row = first.row; row <= Math.min(last.row, first.row + 199); row++) {
      const label = engine.value(tab.id, columnName(first.col) + (row + 1)), value = engine.value(tab.id, columnName(last.col) + (row + 1))
      if (typeof value === 'number') points.push({ label: first.col === last.col ? 'Fila ' + (row + 1) : String(label ?? row + 1), value })
    }
    if (!points.length) return null
    const title = tab.name + ' · ' + chart.range
    return <section className="nx-output" key={index} aria-label={title}><header><h3>{title}</h3><small>{chart.anchor}</small></header>{chart.type === 'donut' ? <DonutChart points={points.filter(point => point.value >= 0)} title={title} /> : chart.type === 'line' ? <LineChart points={points} title={title} /> : <table><caption className="nx-visually-hidden">{title}</caption><tbody>{points.map((point, i) => <tr key={i}><th scope="row">{point.label}</th><td><meter aria-label={point.label} min={Math.min(0, ...points.map(p => p.value))} max={Math.max(1, ...points.map(p => p.value))} value={point.value} /> {point.value.toLocaleString('es-ES')}</td></tr>)}</tbody></table>}</section>
  })}</div>
}
