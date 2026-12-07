import { useDeferredValue, useId, useMemo, useState } from 'react'
import { csvText, numericCell, numericColumns, primaryMetric, searchText } from './rich-data'
import s from './rich-table.module.css'
import { Inline } from './rich-inline'
import { plainInline } from './rich-inline-text'

export function RichTable({ headings, rows, reportView }: { headings: string[]; rows: string[][]; reportView?: 'table' | 'chart' }) {
  const id = useId()
  const columns = useMemo(() => numericColumns(headings, rows), [headings, rows])
  const [view, setView] = useState<'table' | 'chart'>(columns.length ? reportView ?? 'chart' : 'table')
  const [copyStatus, setCopyStatus] = useState('')
  const [chosenMetric, setMetric] = useState<number>()
  const metric = columns.find(column => column.index === chosenMetric)?.index ?? primaryMetric(columns)?.index ?? 1
  const [search, setSearch] = useState('')
  const query = useDeferredValue(searchText(search))
  const [sort, setSort] = useState<{ column: number; direction: 1 | -1 }>()
  const [page, setPage] = useState(0)
  const [selected, select] = useState<number>()
  const filtered = useMemo(() => {
    const data = rows.map((cells, index) => ({ cells, index })).filter(row => searchText(row.cells.join(' ')).includes(query))
    if (sort) data.sort((a, b) => {
      const left = a.cells[sort.column] ?? '', right = b.cells[sort.column] ?? ''
      const l = numericCell(left), r = numericCell(right)
      return sort.direction * (l && r && l.unit === r.unit ? l.value - r.value : left.localeCompare(right, 'es', { numeric: true }))
    })
    return data
  }, [rows, query, sort])
  const points = filtered.flatMap(row => { const cell = numericCell(row.cells[metric] ?? ''); return cell ? [{ ...row, value: cell.value }] : [] })
  const plotted = points.slice(0, 20)
  const minimum = Math.min(0, ...plotted.map(point => point.value))
  const maximum = Math.max(0, ...plotted.map(point => point.value))
  const range = maximum - minimum || 1
  const zero = -minimum / range * 100
  const detail = filtered.find(row => row.index === selected)
  const pages = Math.max(1, Math.ceil(filtered.length / 20))
  const currentPage = Math.min(page, pages - 1)
  function download() {
    const url = URL.createObjectURL(new Blob([csvText(headings, filtered.map(row => row.cells))], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url; link.download = 'comparacion.csv'; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
  async function copyTable() {
    try {
      await navigator.clipboard.writeText(csvText(headings, filtered.map(row => row.cells)))
      setCopyStatus('Tabla copiada.')
    } catch { setCopyStatus('No he podido copiar la tabla. Puedes descargar el CSV.') }
  }
  return <section className={s.root} aria-label="Comparación interactiva">
    <div className={s.toolbar}>
      <div className={s.views} role="group" aria-label="Vista de la comparación">
        <button aria-pressed={view === 'table'} onClick={() => setView('table')}>Tabla</button>
        {!!columns.length && <button aria-pressed={view === 'chart'} onClick={() => setView('chart')}>Gráfico</button>}
      </div>
      <div className={s.exports}>{reportView && <button className={s.csv} onClick={() => void copyTable()}>Copiar tabla</button>}
        <button className={s.csv} onClick={download}>Descargar CSV ↓</button></div>
    </div>
    {copyStatus && <p role="status">{copyStatus}</p>}
    <label className={s.search}>Buscar en la comparación<input type="search" value={search} onChange={event => { setSearch(event.target.value); setPage(0) }} placeholder="Filtrar por cualquier dato…" /></label>
    {view === 'chart' && !!columns.length ? <>
      <div className={s.metric}><label htmlFor={id}>Comparar por</label><select id={id} value={metric} onChange={event => { setMetric(Number(event.target.value)); select(undefined) }}>{columns.map(column => <option key={column.index} value={column.index}>{plainInline(column.heading)}</option>)}</select></div>
      <figure className={s.chart}><figcaption><Inline text={headings[metric]} /></figcaption><ul>{plotted.map(point => <li key={point.index}>
        <button aria-pressed={selected === point.index} onClick={() => select(selected === point.index ? undefined : point.index)}>
          <span className={s.label}>{plainInline(point.cells[0])}</span><span className={s.track} aria-hidden="true"><i className={s.zero} style={{ left: `${zero}%` }} /><i className={s.bar} style={{ left: `${(Math.min(point.value, 0) - minimum) / range * 100}%`, width: `${Math.abs(point.value) / range * 100}%` }} /></span><strong>{plainInline(point.cells[metric])}</strong>
        </button></li>)}</ul></figure>
      <p className={s.note}>{points.length ? `${plotted.length} de ${points.length} filas con valor numérico. Selecciona una barra para ver todos sus datos.` : 'No hay valores numéricos en las filas filtradas.'}</p>
      {detail && <dl className={s.detail}>{headings.map((heading, index) => <div key={index}><dt><Inline text={heading} /></dt><dd><Inline text={detail.cells[index] ?? ''} links /></dd></div>)}</dl>}
    </> : <><div className={reportView ? 'rich-table ' + s.reportTable : 'rich-table'} tabIndex={0} role="region" aria-label="Tabla de comparación, desplazable"><table role="table"><thead role="rowgroup"><tr role="row">{headings.map((heading, index) => <th role="columnheader" key={index} scope="col" aria-sort={sort?.column === index ? sort.direction === 1 ? 'ascending' : 'descending' : 'none'}><button onClick={() => setSort({ column: index, direction: sort?.column === index && sort.direction === 1 ? -1 : 1 })}><Inline text={heading} /><span aria-hidden="true"> {sort?.column === index ? sort.direction === 1 ? '↑' : '↓' : '↕'}</span></button></th>)}</tr></thead>
      <tbody role="rowgroup">{filtered.slice(currentPage * 20, currentPage * 20 + 20).map(row => <tr role="row" key={row.index}>{row.cells.map((cell, index) => <td role="cell" key={index}>{reportView && <span className={s.mobileHeading} aria-hidden="true"><Inline text={headings[index]} /></span>}<span><Inline text={cell} links /></span></td>)}</tr>)}</tbody></table></div>
      <nav className={s.pages} aria-label="Páginas de la comparación"><button disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Anterior</button><span aria-live="polite">{filtered.length} filas · {currentPage + 1} / {pages}</span><button disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}>Siguiente</button></nav></>}
    {!filtered.length && <p role="status">No hay filas que coincidan con la búsqueda.</p>}
  </section>
}
