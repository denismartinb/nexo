import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Cell, ChartSpec, DeliverableView } from '../deliverable-contract'
import { Inline } from '../rich-inline'
import s from './Deliverables.module.css'

export function ArtifactFrame({ html, title }: { html: string; title: string }) {
  return <iframe className={s.frame} title={title} srcDoc={html} sandbox="" referrerPolicy="no-referrer" />
}

const compare = new Intl.Collator('es', { numeric: true, sensitivity: 'base' })
export function ArtifactTable({ columns, rows, sortable = true }: { columns: string[]; rows: Cell[][]; sortable?: boolean }) {
  const [sort, setSort] = useState<{ index: number; asc: boolean }>()
  const ordered = sort ? [...rows].sort((a, b) => {
    const x = a[sort.index], y = b[sort.index]
    const result = typeof x === 'number' && typeof y === 'number' ? x - y : compare.compare(String(x ?? ''), String(y ?? ''))
    return sort.asc ? result : -result
  }) : rows
  return <div className={s.table}><table><thead><tr>{columns.map((column, index) =>
    <th key={column} scope="col" aria-sort={sort?.index === index ? sort.asc ? 'ascending' : 'descending' : undefined}>
      {sortable ? <button type="button" onClick={() => setSort({ index, asc: sort?.index !== index || !sort.asc })}>
        <Inline text={column} /> <span aria-hidden="true">{sort?.index === index ? sort.asc ? '↑' : '↓' : '↕'}</span>
      </button> : <Inline text={column} />}
    </th>)}</tr></thead><tbody>
      {ordered.map((row, index) => <tr key={index}>{row.map((value, column) => <td key={column}>{value === null ? '—' : typeof value === 'boolean' ? value ? 'Sí' : 'No' : typeof value === 'string' ? <Inline text={value} links /> : value}</td>)}</tr>)}
    </tbody></table></div>
}

export function ArtifactChart({ chart, fixed = false }: { chart: ChartSpec; fixed?: boolean }) {
  const Chart = chart.type === 'bar' ? BarChart : LineChart
  const plot = <Chart data={chart.points} {...(fixed ? { width: 650, height: 280 } : {})}>
    <CartesianGrid vertical={false} stroke="var(--nx-line-15)" />
    <XAxis dataKey="category" stroke="var(--nx-muted)" minTickGap={12} />
    <YAxis stroke="var(--nx-muted)" width={52} />
    {!fixed && <Tooltip />}
    {chart.type === 'bar'
      ? <Bar dataKey="value" name={chart.label} fill="var(--nx-accent)" radius={[5, 5, 0, 0]} isAnimationActive={false} />
      : <Line dataKey="value" name={chart.label} stroke="var(--nx-accent)" strokeWidth={3} isAnimationActive={false} />}
  </Chart>
  return <div className={s.chart} role="img" aria-label={chart.label}>{fixed ? plot : <ResponsiveContainer height={250} width="100%" minWidth={0}>{plot}</ResponsiveContainer>}</div>
}

export function DeliverableContent({ value }: { value: DeliverableView }) {
  if (value.kind === 'table') return <ArtifactTable columns={value.columns} rows={value.rows} />
  if (value.kind === 'chart') return <>
    <ArtifactChart chart={value.chart} />
    <details><summary>Ver los datos del gráfico</summary><ArtifactTable columns={['Categoría', value.chart.label]} rows={value.chart.points.map(point => [point.category, point.value])} /></details>
  </>
  return <ArtifactFrame html={value.html} title={value.title} />
}
