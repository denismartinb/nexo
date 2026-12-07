import { lazy, Suspense, useState } from 'react'
import { DonutChart, LineChart } from './Charts'
import { InteractiveOutput } from './interactive'
import { money, type OutputProps } from './types'
import './outputs.css'

const MapOutput = lazy(() => import('./MapOutput'))
export function OutputCard({ output, onAction }: OutputProps) {
  const [sort, setSort] = useState<{ col: number; direction: number }>({ col: 0, direction: 1 })
  const [selected, setSelected] = useState('')
  const [slide, setSlide] = useState(0)
  let body
  switch (output.component) {
    case 'comparison': {
      const p = output.props
      const rows = p.rows.map((row, i) => ({ ...row, i })).sort((a, b) => {
        const x = a.cells[sort.col], y = b.cells[sort.col]
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), 'es', { numeric: true })) * sort.direction
      })
      body = <div className="nx-output-scroll"><table><thead><tr>{p.columns.map((label, col) => <th key={col} scope="col" aria-sort={sort.col === col ? sort.direction === 1 ? 'ascending' : 'descending' : 'none'}><button onClick={() => setSort({ col, direction: sort.col === col ? -sort.direction : 1 })}>{label} ↕</button></th>)}</tr></thead><tbody>{rows.map(row => <tr key={row.i} className={row.recommended ? 'nx-recommended' : ''}>{row.cells.map((cell, i) => <td key={i}>{typeof cell === 'number' ? cell.toLocaleString('es-ES') : String(cell ?? '')}{i === 0 && row.recommended && <small>Recomendada · {row.reason}</small>}</td>)}</tr>)}</tbody></table><button onClick={() => onAction?.({ action: 'open_as_sheet', payload: p })}>Abrir como hoja ↗</button></div>
      break
    }
    case 'products': body = <div className="nx-output-carousel">{output.props.items.map(item => <article key={item.id} className="nx-product">{item.image && <img src={item.image} alt={item.name} loading="lazy" referrerPolicy="no-referrer" />}<h4>{item.name}</h4><p>{item.detail}</p><strong>{money(item.price)}</strong><button onClick={() => onAction?.({ action: 'buy', payload: item, requiresApproval: true })}>Comprar</button></article>)}</div>; break
    case 'line_chart': body = <LineChart {...output.props} />; break
    case 'donut_chart': body = <DonutChart {...output.props} onSelect={label => onAction?.({ action: 'filter_transactions', payload: label })} />; break
    case 'timeline': body = <><ol className="nx-output-timeline">{output.props.days.map((day, index) => <li key={day.id}><span>{String(index + 1).padStart(2, '0')}</span><details open={index === 0}><summary>{day.title}</summary>{day.items.map((item, i) => <p key={i}>{item}</p>)}</details></li>)}</ol><button onClick={() => onAction?.({ action: 'calendar', payload: output.props })}>Al calendario</button></>; break
    case 'map': body = <Suspense fallback={<p role="status">Abriendo el mapa…</p>}><MapOutput {...output.props} /></Suspense>; break
    case 'images': body = <><div className="nx-output-images">{output.props.images.map(img => <button key={img.id} aria-pressed={selected === img.id} onClick={() => setSelected(img.id)}><img src={img.url} alt={img.alt} loading="lazy" referrerPolicy="no-referrer" /></button>)}</div><button disabled={!selected} onClick={() => onAction?.({ action: 'vary_image', payload: selected })}>Variar la elegida</button></>; break
    case 'canvas': body = <a className="nx-output-artifact" href={'/a/' + output.props.artifactId}>{output.props.thumbnail && <img src={output.props.thumbnail} alt={output.props.title} loading="lazy" />}<span><strong>Abrir lienzo editable ↗</strong><small>{output.props.detail}</small></span></a>; break
    case 'presentation': {
      const p = output.props, current = p.slides[Math.min(slide, p.slides.length - 1)]
      body = <><div className="nx-presentation" aria-live="polite">{current.image && <img src={current.image} alt="" loading="lazy" />}<small>{slide + 1} / {p.slides.length}</small><h4>{current.title}</h4><p>{current.text}</p></div><div className="nx-output-actions"><button disabled={!slide} onClick={() => setSlide(slide - 1)}>← Anterior</button><button disabled={slide === p.slides.length - 1} onClick={() => setSlide(slide + 1)}>Siguiente →</button>{p.pptx && <a href={p.pptx} download>PowerPoint ↓</a>}{p.pdf && <a href={p.pdf} download>PDF ↓</a>}</div></>
      break
    }
    default: body = <InteractiveOutput output={output} onAction={onAction} />
  }
  return <section className={'nx-output nx-output-' + output.component} aria-label={output.props.title}><header><span className="nx-output-spark" aria-hidden="true">✦</span><h3>{output.props.title}</h3></header>{body}</section>
}
