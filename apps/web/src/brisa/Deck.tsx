import { useRef, useState } from 'react'
import type { Mission } from '../mission-types'
import s from './Deck.module.css'

export function Deck({ value }: { value: NonNullable<Mission['deck']> }) {
  const [index, setIndex] = useState(0)
  const stage = useRef<HTMLElement>(null)
  const current = value.slides[index]
  function move(next: number) {
    setIndex(Math.max(0, Math.min(value.slides.length - 1, next)))
  }
  return <section className={s.deck} aria-label={value.title}>
    <header className={s.bar}><strong>{value.title}</strong><div className={s.actions}>
      <a className="button secondary" href={value.pptx} download>PowerPoint</a>
      <a className="button secondary" href={value.pdf} download>PDF</a>
    </div></header>
    <section ref={stage} className={s.stage} tabIndex={0} aria-label="Visor de diapositivas"
      onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey) return
        const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: value.slides.length - 1 }[event.key]
        if (next === undefined) return
        event.preventDefault()
        move(next)
      }}>
      <article className={s.slide} aria-live="polite">
        <small>PRESENTACIÓN / {index + 1}</small>
        <h3>{current.title}</h3>
        <ul>{current.bullets.map((line, i) => <li key={i}>{line}</li>)}</ul>
        {current.table && <table><thead><tr>{current.table.columns.map((cell, i) => <th key={i} scope="col">{cell}</th>)}</tr></thead>
          <tbody>{current.table.rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody></table>}
      </article>
      <nav className={s.bar} aria-label="Controles de presentación">
        <button className="button secondary" onClick={() => move(index - 1)} disabled={index === 0}>Anterior</button>
        <span aria-live="polite">{index + 1} / {value.slides.length}</span>
        <button className="button secondary" onClick={() => move(index + 1)} disabled={index === value.slides.length - 1}>Siguiente</button>
        {document.fullscreenEnabled && <button className="button secondary" onClick={() => {
          void (document.fullscreenElement ? document.exitFullscreen() : stage.current?.requestFullscreen())?.catch(() => undefined)
        }}>Pantalla completa</button>}
      </nav>
    </section>
    <nav className={s.thumbnails} aria-label="Miniaturas">
      {value.slides.map((slide, i) => <button key={i} className={s.thumbnail} aria-current={i === index ? 'step' : undefined}
        onClick={() => move(i)}><span>{i + 1}</span>{slide.title}</button>)}
    </nav>
    <details><summary>Notas del ponente</summary><p>{current.notes}</p></details>
  </section>
}
