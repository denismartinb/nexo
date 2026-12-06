import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useContext, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { post, request, sessionUserKey } from '../client'
import type { DesignRevision, Mission } from '../mission-types'
import { CanvasToolbar } from './CanvasPanel'
import { ParticleOrb } from './ParticleZ'
import { exportPoster, posterInk, type Layer } from './poster-render'
import s from './Design.module.css'

const layers = { background: 'Fondo', title: 'Título', subtitle: 'Fecha y lugar', shape: 'Forma', action: 'Botón' }
const swatches = ['Carbón', 'Azul', 'Ámbar', 'Verde']
const tools = [
  { layer: 'background', name: 'Seleccionar fondo', path: 'M5 3l14 8-6 2-2 6z' },
  { layer: 'title', name: 'Seleccionar texto' },
  { layer: 'shape', name: 'Seleccionar forma', path: 'M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z' },
] as const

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
  const latest = versions.data?.revisions.at(-1) ?? mission.designVersion
  const shown = draft ?? versions.data?.revisions.find(item => item.version === older) ?? latest
  const colors = getComputedStyle(document.documentElement)
  const zoomControls = <><button type="button" aria-label="Alejar" onClick={() => setZoom(value => Math.max(25, value - 10))} disabled={zoom <= 25}>−</button>
    <output aria-label="Zoom">{zoom} %</output>
    <button type="button" aria-label="Acercar" onClick={() => setZoom(value => Math.min(200, value + 10))} disabled={zoom >= 200}>+</button></>

  async function save(patch: Partial<Pick<DesignRevision, 'background' | 'titleSize'>>) {
    if (busy) return
    setBusy(true); setError('')
    if (latest) setDraft({ ...latest, ...patch })
    try {
      const saved = await post<DesignRevision>(path, { version: latest?.version ?? 0, ...patch })
      client.setQueryData<{ revisions: DesignRevision[] }>([...key, mission.designVersion?.version], previous => ({
        revisions: [...(previous?.revisions ?? (latest ? [latest] : [])), saved],
      }))
      await client.invalidateQueries({ queryKey: scope })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se ha podido guardar el diseño.')
      void client.invalidateQueries({ queryKey: key })
    } finally { setBusy(false); setDraft(undefined) }
  }

  if (!mission.design || mission.state !== 'completed') return <p>El diseño todavía no está disponible.</p>
  return <section className={s.editor} aria-label="Editor de diseño">
    {shown && toolbar && createPortal(<>
      <div className={s.tools} role="group" aria-label="Herramientas">{tools.map(tool =>
        <button key={tool.layer} type="button" aria-label={tool.name} aria-pressed={selected === tool.layer} onClick={() => select(tool.layer)}>
          {tool.layer === 'title' ? <span aria-hidden="true">T</span> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d={tool.path} /></svg>}
        </button>)}</div>
      <div className={s.headerZoom} role="group" aria-label="Controles de zoom">{zoomControls}</div>
    </>, toolbar)}
    {(error || versions.error) && <p role="alert">{error || versions.error?.message}</p>}
    {!shown ? <button className="button primary" onClick={() => void save({})} disabled={busy || versions.isPending}>
      {busy ? 'Preparando el cartel…' : 'Preparar el cartel'}
    </button> : <div className={s.layout}>
      <nav className={s.layers} aria-label="Capas">{Object.entries(layers).map(([layer, title]) =>
        <button type="button" key={layer} aria-pressed={selected === layer} onClick={() => select(layer as Layer)}>{title}</button>)}</nav>
      <div className={s.stage}>
        <div className={s.zoomed} role="group" aria-label="Vista del cartel" data-selected={selected}
          style={{ '--poster-zoom': zoom / 62, '--poster-title-size': shown.titleSize + 'px',
            backgroundColor: shown.background, color: `var(${posterInk(shown.background)})` } as CSSProperties}
          onClick={event => { if (event.target === event.currentTarget) select('background') }}>
          <button type="button" className={s.posterShape} data-layer="shape" aria-label="Forma del cartel" aria-pressed={selected === 'shape'} onClick={() => select('shape')} />
          {(['title', 'subtitle', 'action'] as const).map(layer => shown[layer] && <button type="button" key={layer} data-layer={layer}
            aria-pressed={selected === layer} onClick={() => select(layer)}>{shown[layer]}</button>)}
        </div>
        <p className={s.note}><ParticleOrb size={20} state="idle" /><span><strong>Nexo</strong> · Toca cualquier capa del cartel o pídeme cambios en el chat.</span></p>
      </div>
      <aside className={s.properties} aria-label="Propiedades">
        <div className={s.selection}><span>Seleccionado</span><strong>{layers[selected]}</strong></div>
        <div className={s.palette}><span>Color de fondo</span>
        <div className={s.swatches} role="group" aria-label="Colores de fondo">
          {swatches.map((name, index) => {
            const background = colors.getPropertyValue(`--nx-swatch-${index + 1}`).trim().toLowerCase()
            return <button key={name} className={s.swatch} type="button" aria-label={name}
              style={{ backgroundColor: background, '--swatch-color': background } as CSSProperties} aria-pressed={shown.background.toLowerCase() === background}
              disabled={busy || !!older} onClick={() => void save({ background })} />
          })}
        </div>
        </div>
        <fieldset className={s.titleControls} disabled={busy || !!older}>
          <legend>Tamaño del título</legend>
          <div className={s.toolbar}><span>Tamaño del título</span>
            <button type="button" aria-label="Reducir tamaño del título" disabled={shown.titleSize <= 18}
              onClick={() => void save({ titleSize: shown.titleSize - 1 })}>−</button>
            <output aria-label="Tamaño del título">{shown.titleSize}</output>
            <button type="button" aria-label="Aumentar tamaño del título" disabled={shown.titleSize >= 48}
              onClick={() => void save({ titleSize: shown.titleSize + 1 })}>+</button>
          </div>
        </fieldset>
        <details className={s.more}>
          <summary aria-label="Más opciones del cartel"><span className={s.export}>Exportar</span><span className={s.zoom}>{zoom} %</span></summary>
          <div className={s.options}>
            <div className={s.toolbar}>
              {!toolbar && <div className={s.detailZoom}>{zoomControls}</div>}
              {latest && <label>Versión <select value={older ?? latest.version} disabled={busy} onChange={event => {
                const version = Number(event.target.value)
                setOlder(version === latest.version ? undefined : version)
              }}>
                {(versions.data?.revisions ?? [latest]).map(item => <option key={item.version} value={item.version}>{item.version}</option>)}
              </select></label>}
            </div>
            <label>Color de fondo <input type="color" value={shown.background} disabled={busy || !!older} onChange={event => {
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
