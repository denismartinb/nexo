import { useEffect, useMemo, useRef, useState } from 'react'
import { Layer, Stage, Transformer } from 'react-konva'
import type Konva from 'konva'
import type { ArtifactRecord } from '../../../../packages/contracts/src/artifacts'
import type { CanvasNode, CanvasPatchInput, EditorSelection } from '../../../../packages/contracts/src/editing'
import { artifactsCopy as c } from '../copy/artifacts-es'
import { useEditor, type EditorTransport } from './useEditor'
import { CanvasNodeView } from './CanvasNodeView'
import { downloadBlob } from './sheet-export'
import './editors.css'

type Content = { nodes: CanvasNode[]; archivedNodes?: CanvasNode[] }
export function CanvasEditor({ artifactId, initialNodes, initialVersion, transport, live = true, readOnly = false, onContextChange, onRequest, onSaved }: {
  artifactId: string; initialNodes?: CanvasNode[]; initialVersion?: number; transport?: EditorTransport; live?: boolean; readOnly?: boolean; onSaved?: (artifact: ArtifactRecord) => void
  onContextChange?: (selection: EditorSelection) => void; onRequest?: (text: string, selection?: EditorSelection) => void | Promise<void>
}) {
  const initial = useMemo(() => initialNodes ? { nodes: initialNodes } : undefined, [initialNodes])
  const editor = useEditor<Content>({ artifactId, kind: 'canvas', initial, initialVersion, transport, live, readOnly, onSaved })
  const stage = useRef<Konva.Stage>(null), transformer = useRef<Konva.Transformer>(null), host = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 600, height: 550 }), [zoom, setZoom] = useState(.64), [pan, setPan] = useState({ x: 36, y: 54 })
  const [selection, setSelection] = useState<string>(), [tool, setTool] = useState<'select' | 'pan'>('select'), [layers, setLayers] = useState(false)
  const [textId, setTextId] = useState<string>(), [textDraft, setTextDraft] = useState(''), [fontsReady, setFontsReady] = useState(false)
  const [colors, setColors] = useState({ ink: '', accent: '', background: '', swatches: [] as string[] })
  const [cursor, setCursor] = useState<{ x: number; y: number }>(), [exportError, setExportError] = useState('')
  const gesture = useRef<{ distance: number; zoom: number } | undefined>(undefined)
  const nodes = editor.content?.nodes ?? [], chosen = nodes.find(node => node.id === selection), roots = nodes.filter(node => !node.parentId).sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0))
  const context: Extract<EditorSelection, { kind: 'canvas' }> = { kind: 'canvas', nodeIds: selection ? [selection] : [], label: chosen?.name ?? c.canvas }
  useEffect(() => {
    void Promise.all([document.fonts.load('600 26px "Inter Tight"'), document.fonts.load('400 16px Inter')]).then(() => setFontsReady(true))
    const update = () => {
      if (!host.current) return
      const box = host.current.getBoundingClientRect(), css = getComputedStyle(host.current), color = (name: string) => css.getPropertyValue(name).trim()
      setSize({ width: Math.max(280, box.width), height: Math.max(420, Math.min(650, window.innerHeight - 240)) })
      setColors({ ink: color('--nx-ink'), accent: color('--nx-accent'), background: color('--nx-surface'), swatches: ['--nx-surface', '--nx-accent', '--nx-swatch-4', '--nx-ink'].map(color) })
    }
    update(); const resize = new ResizeObserver(update); if (host.current) resize.observe(host.current)
    const theme = new MutationObserver(update); theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette', 'class'] })
    return () => { resize.disconnect(); theme.disconnect() }
  }, [!!editor.content])
  useEffect(() => {
    const shape = selection ? stage.current?.findOne('#' + selection) : undefined
    transformer.current?.nodes(shape && !chosen?.locked && !readOnly ? [shape] : []); transformer.current?.getLayer()?.batchDraw()
  }, [selection, editor.content, chosen?.locked, fontsReady, readOnly])
  useEffect(() => {
    if (!live || readOnly) return
    const stream = new EventSource('/v1/artifacts/' + artifactId + '/editor-events')
    let timer: ReturnType<typeof setTimeout>
    stream.onmessage = event => { try { const value = JSON.parse(event.data); if (value.type === 'canvas.cursor') { setCursor(value); clearTimeout(timer); timer = setTimeout(() => setCursor(undefined), 1800) } } catch {} }
    return () => { stream.close(); clearTimeout(timer) }
  }, [artifactId, live, readOnly])
  function select(id?: string) { setSelection(id); const node = nodes.find(n => n.id === id); onContextChange?.({ kind: 'canvas', nodeIds: id ? [id] : [], label: node?.name ?? c.canvas }) }
  async function patch(input: Partial<CanvasPatchInput> & { summary: string }) { return editor.save({ set: [], add: [], remove: [], ...input }) }
  function update(id: string, props: Partial<CanvasNode>) { void patch({ summary: 'Actualizado ' + (nodes.find(n => n.id === id)?.name ?? 'elemento'), set: [{ nodeId: id, props }] }) }
  function fit() {
    const frames = roots.filter(n => n.type === 'frame')
    if (!frames.length) return
    const left = Math.min(...frames.map(n => n.x)), top = Math.min(...frames.map(n => n.y)), right = Math.max(...frames.map(n => n.x + n.w)), bottom = Math.max(...frames.map(n => n.y + n.h))
    const next = Math.max(.1, Math.min(2, (size.width - 60) / (right - left), (size.height - 80) / (bottom - top)))
    setZoom(next); setPan({ x: 30 - left * next, y: 50 - top * next })
  }
  function newNode(type: 'text' | 'rect' | 'frame') {
    if (readOnly) return
    const frame = chosen?.type === 'frame' ? chosen : roots.find(n => n.type === 'frame')
    const node: CanvasNode = { id: 'n-' + crypto.randomUUID(), type, name: type === 'text' ? c.newText : type === 'frame' ? 'Cartel A4' : 'Forma', ...(type !== 'frame' && frame ? { parentId: frame.id } : {}), x: type === 'frame' ? Math.max(0, ...roots.map(n => n.x + n.w + 40)) : 30, y: 40, w: type === 'frame' ? 620 : 220, h: type === 'frame' ? 877 : 70, fill: type === 'frame' ? colors.background : colors.accent,
      ...(type === 'text' ? { text: { content: c.newText, font: 'Inter Tight', size: 26, weight: 600, lineHeight: 1.1, letterSpacing: -.5, color: colors.ink, align: 'left' } } : {}) }
    void patch({ summary: type === 'text' ? c.newText : c.newShape, add: [node] }).then(saved => { if (saved) select(node.id) })
  }
  async function exportFrame(mime: 'image/png' | 'image/jpeg') {
    setExportError('')
    try {
      const frame = chosen?.type === 'frame' ? chosen : nodes.find(n => n.id === chosen?.parentId && n.type === 'frame') ?? roots.find(n => n.type === 'frame')
      if (!frame || !stage.current) return
      transformer.current?.hide()
      const group = stage.current.findOne('#' + frame.id)
      // Explicit crop omits frame labels and exports in base coordinates, independent of viewport zoom.
      const uri = group!.toDataURL({ x: pan.x + frame.x * zoom, y: pan.y + frame.y * zoom, width: frame.w * zoom, height: frame.h * zoom, pixelRatio: 2 / zoom, mimeType: mime, quality: .96 })
      const blob = await (await fetch(uri)).blob(); downloadBlob(blob, frame.name + (mime === 'image/png' ? '.png' : '.jpg'))
    } catch { setExportError('No se pudo exportar. Comprueba que las imágenes permitan su descarga.') }
    finally { transformer.current?.show() }
  }
  if (!editor.content) return <p role={editor.error ? 'alert' : 'status'}>{editor.error || c.loading}</p>
  return <section className="nx-editor nx-canvas-editor" aria-label={c.canvas}>
    <div ref={host} className="nx-canvas-host"><div className="nx-canvas-top"><label><span className="nx-visually-hidden">{c.zoom}</span><select value={zoom} onChange={event => setZoom(Number(event.target.value))}>{[...new Set([.25, .5, .64, .75, 1, 1.5, 2, zoom])].sort((a, b) => a - b).map(z => <option key={z} value={z}>{Math.round(z * 100)} %</option>)}</select></label><button onClick={fit}>{c.fit}</button><button aria-expanded={layers} onClick={() => setLayers(!layers)}>▱ Capas</button></div>
      {!nodes.length && <p className="nx-canvas-empty">{c.noCanvas}</p>}
      {fontsReady && <Stage ref={stage} width={size.width} height={size.height} scaleX={zoom} scaleY={zoom} x={pan.x} y={pan.y} draggable={tool === 'pan'} onDragEnd={event => { if (event.target === stage.current) setPan({ x: event.target.x(), y: event.target.y() }) }} onMouseDown={event => { if (event.target === event.target.getStage()) select() }} onTouchStart={event => { if (event.target === event.target.getStage()) select() }}
        onWheel={event => { event.evt.preventDefault(); const point = stage.current!.getPointerPosition()!, next = Math.max(.1, Math.min(2, zoom * (event.evt.deltaY < 0 ? 1.08 : 1 / 1.08))); setZoom(next); setPan({ x: point.x - (point.x - pan.x) / zoom * next, y: point.y - (point.y - pan.y) / zoom * next }) }}
        onTouchMove={event => { const touches = event.evt.touches; if (touches.length !== 2) return; event.evt.preventDefault(); stage.current?.stopDrag(); const distance = Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY); gesture.current ??= { distance, zoom }; setZoom(Math.max(.1, Math.min(2, gesture.current.zoom * distance / gesture.current.distance))) }} onTouchEnd={() => { gesture.current = undefined }}>
        <Layer>{roots.map(node => <CanvasNodeView key={node.id} node={node} all={nodes} onSelect={select} onUpdate={update} interactive={tool === 'select' && !readOnly} onText={id => { if (readOnly) return; setTextId(id); setTextDraft(nodes.find(n => n.id === id)?.text?.content ?? '') }} {...colors} />)}<Transformer ref={transformer} rotateEnabled={false} flipEnabled={false} enabledAnchors={['top-left', 'top-right', 'bottom-left', 'bottom-right']} anchorSize={8 / zoom} anchorFill={colors.background} anchorStroke={colors.accent} borderStroke={colors.accent} borderStrokeWidth={2 / zoom} boundBoxFunc={(oldBox, newBox) => newBox.width < 8 || newBox.height < 8 ? oldBox : newBox} /></Layer>
      </Stage>}
      {cursor && <div className="nx-nexo-cursor" style={{ left: cursor.x * zoom + pan.x, top: cursor.y * zoom + pan.y }}>↖<span>Nexo</span></div>}
      {layers && <ul className="nx-canvas-layers" aria-label="Capas del lienzo">{nodes.map(node => <li key={node.id}><button aria-pressed={node.id === selection} onClick={() => select(node.id)}>{node.parentId ? '↳ ' : '▱ '}{node.name}</button><button aria-label={(node.locked ? 'Desbloquear ' : 'Bloquear ') + node.name} aria-pressed={!!node.locked} disabled={readOnly} onClick={() => update(node.id, { locked: !node.locked })}>{node.locked ? '⊠' : '□'}</button><button aria-label={(node.hidden ? 'Mostrar ' : 'Ocultar ') + node.name} aria-pressed={!!node.hidden} disabled={readOnly} onClick={() => update(node.id, { hidden: !node.hidden })}>◉</button></li>)}</ul>}
      {textId && <div className="nx-canvas-text-editor"><label>{c.editText}<textarea autoFocus value={textDraft} onChange={event => setTextDraft(event.target.value)} /></label><button onClick={() => { const node = nodes.find(n => n.id === textId); if (node?.text) update(textId, { text: { ...node.text, content: textDraft } }); setTextId(undefined) }}>Guardar</button><button onClick={() => setTextId(undefined)}>Cancelar</button></div>}
      <div className="nx-canvas-tools" role="toolbar" aria-label="Herramientas de lienzo"><button aria-pressed={tool === 'select'} onClick={() => setTool('select')} aria-label="Seleccionar">↖</button><button aria-pressed={tool === 'pan'} onClick={() => setTool('pan')} aria-label="Mover lienzo">✥</button><button disabled={readOnly} onClick={() => newNode('frame')} aria-label="Añadir marco A4">▣</button><button disabled={readOnly} onClick={() => newNode('text')} aria-label={c.newText}>T</button><button disabled={readOnly} onClick={() => newNode('rect')} aria-label={c.newShape}>□</button><button disabled={readOnly} onClick={() => onRequest?.('Añade una imagen a este lienzo', context)} aria-label="Añadir imagen">▧</button><button disabled={readOnly} onClick={() => onRequest?.(c.variants, context)} aria-label={c.variants}>✦</button></div>
    </div>
    {chosen && <div className="nx-canvas-properties"><strong>{chosen.text?.font ?? chosen.name}</strong>{chosen.text && <label><span className="nx-visually-hidden">Tamaño de texto</span><input type="number" aria-label="Tamaño de texto" min="4" max="1000" disabled={readOnly || chosen.locked} value={chosen.text.size} onChange={event => { const value = Number(event.target.value); if (value >= 4 && value <= 1000) update(chosen.id, { text: { ...chosen.text!, size: value } }) }} /></label>}{colors.swatches.map((color, i) => <button key={i} className="nx-color-swatch" style={{ background: color }} aria-label={['Papel', 'Acento', 'Musgo', 'Tinta'][i]} disabled={chosen.locked || editor.busy || readOnly} onClick={() => update(chosen.id, chosen.text ? { text: { ...chosen.text, color } } : { fill: color })} />)}<button disabled={readOnly} onClick={() => onRequest?.('Cambia ' + chosen.name, context)}>{c.request}</button></div>}
    {chosen?.variantOf && <div className="nx-editor-actions"><button disabled={editor.busy || readOnly} onClick={() => void editor.save({ useVariant: chosen.id, summary: 'Elegida la variante ' + chosen.name })}>{c.useVariant}</button><button disabled={readOnly} onClick={() => onRequest?.('Más variantes de ' + chosen.name, context)}>Más variantes</button></div>}
    {editor.summary && <div className="nx-editor-notice" role="status"><span>✦ {editor.summary}</span>{editor.undoVersion && <button onClick={() => void editor.undo()} disabled={editor.busy || readOnly}>{c.undo}</button>}</div>}
    {(editor.error || exportError) && <p className="nx-editor-error" role="alert">{editor.error || exportError}<button onClick={() => void editor.retry()}>{c.retry}</button></p>}
    <div className="nx-editor-actions"><button onClick={() => void exportFrame('image/png')}>{c.exportPng}</button><button onClick={() => void exportFrame('image/jpeg')}>{c.exportJpg}</button><small>{editor.busy ? c.saving : c.saved} · v{editor.version}</small></div>
  </section>
}
