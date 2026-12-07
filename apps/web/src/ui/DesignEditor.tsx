import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useContext, useState, type CSSProperties, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { post, request, sessionUserKey } from '../client'
import type { DesignRevision, Mission } from '../mission-types'
import { CanvasToolbar } from './CanvasPanel'
import { ParticleOrb } from './ParticleZ'
import { exportPoster, posterInk, type Layer } from './poster-render'
import s from './Design.module.css'

const layers = { background: 'Fondo', title: 'Título', subtitle: 'Fecha y lugar', shape: 'Forma', action: 'Botón' }
const swatches = ['Carbón', 'Azul', 'Ámbar', 'Verde']
const percent = (value: number) => value * 100 + '%'
const annotationLimit = 10

export function DesignEditor({ mission }: { mission: Mission }) {
  const client = useQueryClient()
  const toolbar = useContext(CanvasToolbar)
  const scope = ['brisa', sessionUserKey()]
  const path = 'missions/' + mission.id + '/design'
  const key = [...scope, path]
  const versions = useQuery({ queryKey: [...key, mission.designVersion?.version], queryFn: ({ signal }) => request<{ revisions: DesignRevision[] }>(path, { signal }),
    enabled: !!mission.design && mission.state === 'completed' })
  const [selected, select] = useState<Layer>('title')
  const [older, setOlder] = useState<number>()
  const [zoom, setZoom] = useState(62)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<DesignRevision>()
  const [pointer, setPointer] = useState<Layer>('background')
  const [comment, setComment] = useState<{ x: number; y: number; text: string }>()
  const latest = versions.data?.revisions.at(-1) ?? mission.designVersion
  const shown = draft ?? versions.data?.revisions.find(item => item.version === older) ?? latest
  const editable = !busy && !older && !mission.readOnly
  const frames = shown?.frame ?? []
  const notes = shown?.notes ?? []
  const colors = getComputedStyle(document.documentElement)
  const zoomControls = <><button type="button" aria-label="Alejar" onClick={() => setZoom(value => Math.max(25, value - 10))} disabled={zoom <= 25}>−</button>
    <output aria-label="Zoom">{zoom} %</output>
    <button type="button" aria-label="Acercar" onClick={() => setZoom(value => Math.min(200, value + 10))} disabled={zoom >= 200}>+</button></>

  async function save(patch: Partial<Pick<DesignRevision, 'background' | 'titleSize' | 'frame' | 'notes'>>) {
    if (!editable) return false
    setBusy(true); setError('')
    if (latest) setDraft({ ...latest, ...patch })
    try {
      const saved = await post<DesignRevision>(path, { version: latest?.version ?? 0, ...patch })
      client.setQueryData<{ revisions: DesignRevision[] }>([...key, mission.designVersion?.version], previous => ({
        revisions: [...(previous?.revisions ?? (latest ? [latest] : [])), saved],
      }))
      await client.invalidateQueries({ queryKey: scope })
      return true
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se ha podido guardar el diseño.')
      void client.invalidateQueries({ queryKey: key })
      return false
    } finally { setBusy(false); setDraft(undefined) }
  }

  function selectLayer(layer: Layer) {
    select(layer)
    if (layer === 'background' || layer === 'title' || layer === 'shape') setPointer(layer)
  }

  function chooseAnchor(event: MouseEvent<HTMLDivElement>) {
    if (comment && editable) {
      const { left, top, width, height } = event.currentTarget.getBoundingClientRect()
      const coordinate = (value: number) => Math.max(0, Math.min(1, value))
      setComment({ ...comment, x: coordinate((event.clientX - left) / width), y: coordinate((event.clientY - top) / height) })
    } else if (event.target === event.currentTarget) selectLayer('background')
  }

  function addFrame() {
    const inset = 0.04 + frames.length * 0.018
    return save({ frame: [...frames, { x: inset, y: inset, width: 1 - 2 * inset, height: 1 - 2 * inset }] })
  }

  const startComment = () => setComment({ x: 0.5, y: 0.5, text: '' })
  const canFrame = editable && frames.length < annotationLimit
  const canComment = editable && notes.length < annotationLimit && !comment

  if (!mission.design || mission.state !== 'completed') return <p>El diseño todavía no está disponible.</p>
  return <section className={s.editor} aria-label="Editor de diseño">
    {shown && toolbar && createPortal(<>
      <div className={s.tools} role="group" aria-label="Herramientas">
        <button type="button" aria-label="Seleccionar fondo" aria-pressed={pointer === 'background'} onClick={() => selectLayer('background')}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3l14 8-6 2-2 6z" /></svg>
        </button>
        <button type="button" aria-label="Marco" disabled={!canFrame} onClick={() => void addFrame()}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3v18M17 3v18M3 7h18M3 17h18" /></svg>
        </button>
        <button type="button" aria-label="Seleccionar texto" aria-pressed={pointer === 'title'} onClick={() => selectLayer('title')}>T</button>
        <button type="button" aria-label="Seleccionar forma" aria-pressed={pointer === 'shape'} onClick={() => selectLayer('shape')}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" /></svg>
        </button>
        <button type="button" aria-label="Comentar" disabled={!canComment} onClick={startComment}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-6.4A8 8 0 1 1 21 12z" /></svg>
        </button>
      </div>
      <div className={s.headerZoom} role="group" aria-label="Controles de zoom">{zoomControls}</div>
    </>, toolbar)}
    {(error || versions.error) && <p role="alert">{error || versions.error?.message}</p>}
    {!shown ? mission.readOnly ? <p>Esta misión anterior es de solo lectura.</p> : <button className="button primary" onClick={() => void save({})} disabled={!editable || versions.isPending}>
      {busy ? 'Preparando el cartel…' : 'Preparar el cartel'}
    </button> : <div className={s.layout}>
      <nav className={s.layers} aria-label="Capas">{Object.entries(layers).map(([layer, title]) =>
        <button type="button" key={layer} aria-pressed={selected === layer} onClick={() => selectLayer(layer as Layer)}>{title}</button>)}</nav>
      <div className={s.stage}>
        <div className={s.zoomed} role="group" aria-label="Vista del cartel" data-selected={selected}
          style={{ '--poster-zoom': zoom / 62, '--poster-title-size': shown.titleSize + 'px',
            backgroundColor: shown.background, color: `var(${posterInk(shown.background)})` } as CSSProperties}
          onClick={chooseAnchor}>
          {frames.map((frame, index) => <span key={index} role="img" aria-label={`Marco ${index + 1}`} className={s.frame}
            style={{ left: percent(frame.x), top: percent(frame.y), width: percent(frame.width), height: percent(frame.height) }} />)}
          <button type="button" className={s.posterShape} data-layer="shape" aria-label="Forma del cartel" aria-pressed={selected === 'shape'} onClick={() => !comment && selectLayer('shape')} />
          {(['title', 'subtitle', 'action'] as const).map(layer => shown[layer] && <button type="button" key={layer} data-layer={layer}
            aria-pressed={selected === layer} onClick={() => !comment && selectLayer(layer)}>{shown[layer]}</button>)}
          {notes.map((note, index) => <details key={`${shown.version}-${index}`} className={s.pin} style={{ left: percent(note.x), top: percent(note.y) }}
            data-right={note.x > 0.5} data-bottom={note.y > 0.5}>
            <summary aria-label={`Nota ${index + 1}`}>{index + 1}</summary><span>{note.text}</span>
          </details>)}
          {comment && <span className={s.pin} aria-hidden="true" style={{ left: percent(comment.x), top: percent(comment.y) }}>+</span>}
        </div>
        {comment && <form aria-label="Nueva nota del cartel" className={s.comment} onSubmit={async event => {
          event.preventDefault()
          if (comment.text.trim() && await save({ notes: [...notes, { ...comment, text: comment.text.trim() }] })) setComment(undefined)
        }}>
          <label>Nota <input autoFocus required maxLength={120} value={comment.text} disabled={!editable}
            onChange={event => setComment({ ...comment, text: event.target.value })} /></label>
          <small>Toca el cartel para cambiar el anclaje.</small>
          <button type="submit" disabled={!editable || !comment.text.trim()}>Guardar nota</button>
          <button type="button" disabled={busy} onClick={() => setComment(undefined)}>Cancelar</button>
        </form>}
        <p className={s.note}><ParticleOrb size={20} state="idle" /><span>{mission.readOnly ? 'Esta misión anterior es de solo lectura.' : <><strong>Nexo</strong> · Toca cualquier capa del cartel o pídeme cambios en el chat.</>}</span></p>
      </div>
      <aside className={s.properties} aria-label="Propiedades">
        <div className={s.selection}><span>Seleccionado</span><strong>{layers[selected]}</strong></div>
        <div className={s.palette}><span>Color de fondo</span>
        <div className={s.swatches} role="group" aria-label="Colores de fondo">
          {swatches.map((name, index) => {
            const background = colors.getPropertyValue(`--nx-swatch-${index + 1}`).trim().toLowerCase()
            return <button key={name} className={s.swatch} type="button" aria-label={name}
              style={{ backgroundColor: background, '--swatch-color': background } as CSSProperties} aria-pressed={shown.background.toLowerCase() === background}
              disabled={!editable} onClick={() => void save({ background })} />
          })}
        </div>
        </div>
        <fieldset className={s.titleControls} disabled={!editable}>
          <legend>Tamaño del título</legend>
          <div className={s.toolbar}><span>Tamaño del título</span>
            <button type="button" aria-label="Reducir tamaño del título" disabled={shown.titleSize <= 18}
              onClick={() => void save({ titleSize: shown.titleSize - 1 })}>−</button>
            <output aria-label="Tamaño del título">{shown.titleSize} px</output>
            <button type="button" aria-label="Aumentar tamaño del título" disabled={shown.titleSize >= 48}
              onClick={() => void save({ titleSize: shown.titleSize + 1 })}>+</button>
          </div>
        </fieldset>
        <details className={s.more}>
          <summary aria-label="Más opciones del cartel"><span className={s.export}>Exportar</span><span className={s.zoom}>{zoom} %</span></summary>
          <div className={s.options}>
            <div className={s.toolbar}>
              {!toolbar && <div className={s.detailZoom}>{zoomControls}</div>}
              {!toolbar && <button type="button" disabled={!canFrame} onClick={() => void addFrame()}>Marco</button>}
              {!toolbar && <button type="button" disabled={!canComment} onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); startComment() }}>Comentar</button>}
              {latest && <label>Versión <select value={older ?? latest.version} disabled={busy} onChange={event => {
                const version = Number(event.target.value)
                setComment(undefined)
                setOlder(version === latest.version ? undefined : version)
              }}>
                {(versions.data?.revisions ?? [latest]).map(item => <option key={item.version} value={item.version}>{item.version}</option>)}
              </select></label>}
            </div>
            <label>Color de fondo <input type="color" value={shown.background} disabled={!editable} onChange={event => {
              if (event.target.value.toLowerCase() !== latest?.background.toLowerCase()) void save({ background: event.target.value })
            }} /></label>
            {(['png', 'pdf'] as const).map(format => <button className="button secondary" key={format} disabled={busy}
              onClick={() => void exportPoster(shown, format).catch(() => setError('No se ha podido exportar el cartel.'))}>Exportar {format.toUpperCase()}</button>)}
          </div>
        </details>
      </aside>
    </div>}
  </section>
}
