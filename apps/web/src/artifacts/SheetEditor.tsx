import { useEffect, useMemo, useRef, useState } from 'react'
import type { ArtifactRecord } from '../../../../packages/contracts/src/artifacts'
import type { EditorSelection, SheetContent, SheetOp, SheetTab,SheetChart } from '../../../../packages/contracts/src/editing'
import { columnName, parseA1, SheetEngine } from '../../../../packages/sheet/src/index'
import { artifactsCopy as c } from '../copy/artifacts-es'
import { useEditor, type EditorTransport } from './useEditor'
import { SheetGrid } from './SheetGrid'
import { SheetCharts } from './SheetCharts'
import { exportCsv, exportExcel } from './sheet-export'
import './editors.css'

export function SheetEditor({ artifactId, initialTabs, initialCharts,initialVersion, title = 'Hoja de cálculo', transport, live, readOnly = false, onSaved, onContextChange, onRequest }: {
  artifactId: string; initialTabs?: SheetTab[]; initialCharts?:SheetChart[]; initialVersion?: number; title?: string; transport?: EditorTransport; live?: boolean; readOnly?: boolean
  onSaved?: (artifact: ArtifactRecord) => void; onContextChange?: (selection: EditorSelection) => void; onRequest?: (text: string, selection?: EditorSelection) => void | Promise<void>
}) {
  const initial = useMemo(() => initialTabs ? { tabs: initialTabs,charts:initialCharts } : undefined, [initialTabs,initialCharts])
  const editor = useEditor<SheetContent>({ artifactId, kind: 'sheet', initial, initialVersion, transport, live, readOnly, onSaved })
  const [activeTab, setActiveTab] = useState(initialTabs?.[0]?.id ?? ''), [range, setRange] = useState('A1'), [draft, setDraft] = useState('')
  const [column, setColumn] = useState<number>(), [exporting, setExporting] = useState(false)
  const [explanation, setExplanation] = useState<{ value: unknown; formula: string | null; precedents: { cell: string; value: unknown }[] }>()
  const formula = useRef<HTMLInputElement>(null), explanationSheet = useRef<HTMLDialogElement>(null)
  const tabs = editor.content?.tabs ?? [], tab = tabs.find(tab => tab.id === activeTab) ?? tabs[0]
  const engine = useMemo(() => new SheetEngine(tabs), [editor.content])
  const ref = range.split(':')[0], cell = tab?.cells[ref]
  useEffect(() => { setDraft(String(cell?.f ?? cell?.v ?? '')) }, [tab?.id, range, cell])
  const context: Extract<EditorSelection, { kind: 'sheet' }> = { kind: 'sheet', sheet: tab?.id ?? '', range, label: range.includes(':') ? 'Rango ' + range : range }
  function select(value: string) { setRange(value); onContextChange?.({ ...context, range: value, label: value }) }
  async function apply(ops: SheetOp[], summary: string) { return editor.save({ ops, summary }) }
  async function commit() {
    if (!tab || editor.busy || readOnly || draft === String(cell?.f ?? cell?.v ?? '')) return
    const clean = draft.trim(), numeric = /^-?\d+(?:[.,]\d+)?$/.test(clean)
    const value = clean.startsWith('=') ? { v: null, f: clean } : { v: numeric ? Number(clean.replace(',', '.')) : clean === '' ? null : draft }
    await apply([{ op: 'set', tab: tab.id, a1: ref, cell: { ...cell, f: undefined, ...value } }], 'Actualizada la celda ' + ref)
  }
  async function explain() {
    const result = { formula: cell?.f ?? null, value: engine.value(tab.id, ref), precedents: engine.precedents(tab.id, ref) }
    setExplanation(result); explanationSheet.current?.showModal()
  }
  if (!editor.content) return <div role={editor.error ? 'alert' : 'status'}>{editor.error || c.loading}</div>
  if (!tab) return <p>{c.noSheet}</p>
  const pos = parseA1(ref)
  return <section className="nx-editor nx-sheet-editor" aria-label={c.sheet}>
    <div className="nx-formula-bar"><strong>{ref}</strong><span aria-hidden="true">ƒ</span><input ref={formula} aria-label={c.formula} value={draft} disabled={editor.busy || readOnly} onChange={event => setDraft(event.target.value)} onBlur={() => void commit()} onKeyDown={event => { if (event.key === 'Enter') { void commit(); formula.current?.blur() } if (event.key === 'Escape') { setDraft(String(cell?.f ?? cell?.v ?? '')); formula.current?.blur() } }} /></div>
    <SheetGrid tab={tab} engine={engine} selection={range} onSelect={select} onEdit={value => { select(value); formula.current?.focus(); formula.current?.select() }} onColumn={value => { if (!readOnly) setColumn(value) }} changed={editor.changed} disabled={editor.busy || readOnly} />
    {!!editor.content.charts?.length && <SheetCharts charts={editor.content.charts.filter(chart => chart.tab === tab.id)} tabs={tabs} />}
    {column !== undefined && <div className="nx-editor-menu" role="group" aria-label={'Columna ' + columnName(column)}><strong>Columna {columnName(column)}</strong><button disabled={editor.busy || readOnly} onClick={() => { void apply([{ op: 'insert_col', tab: tab.id, at: columnName(column), header: 'Nueva columna' }], 'Columna insertada'); setColumn(undefined) }}>{c.insert}</button><button disabled={editor.busy || readOnly} onClick={() => {
      void apply([{ op: 'sort', tab: tab.id, column: columnName(column), direction: 'asc' }], 'Filas ordenadas por ' + columnName(column)); setColumn(undefined)
    }}>{c.sort}</button><button onClick={() => setColumn(undefined)}>Cerrar</button></div>}
    {editor.summary && <div className="nx-editor-notice" role="status"><span>✦ <strong>Hecho.</strong> {editor.summary}</span>{editor.undoVersion && <button disabled={editor.busy || readOnly} onClick={() => void editor.undo()}>{c.undo}</button>}</div>}
    {editor.error && <div className="nx-editor-error" role="alert">{editor.error}<button onClick={() => void editor.retry()}>{c.retry}</button></div>}
    <div className="nx-sheet-bottom"><div className="nx-sheet-tabs" role="tablist" aria-label={c.tabs}>{tabs.map(t => <button key={t.id} role="tab" aria-selected={t.id === tab.id} onClick={() => { setActiveTab(t.id); select('A1') }}>{t.name}</button>)}<button aria-label={c.addTab} disabled={editor.busy || readOnly} onClick={() => void apply([{ op: 'add_tab', name: 'Hoja ' + (tabs.length + 1) }], 'Nueva pestaña')}>+</button></div>
      <div className="nx-editor-actions"><button disabled={editor.busy || readOnly} onClick={() => void explain().catch(() => onRequest?.(c.explain, context))}>{c.explain}</button><button disabled={exporting} onClick={() => { setExporting(true); void exportExcel(tabs, title).finally(() => setExporting(false)) }}>{c.excel}</button><button onClick={() => exportCsv(tab, title)}>{c.csv}</button><button disabled={readOnly || editor.busy} onClick={() => void apply([{ op: 'set', tab: tab.id, a1: ref, cell: { ...cell, v: cell?.v ?? null, fmt: 'eur' } }], 'Formato moneda en ' + ref)}>€</button></div>
      <small>{exporting ? c.exporting : editor.busy ? c.saving : c.saved} · {columnName(pos.col)}{pos.row + 1} · v{editor.version}</small></div>
    <dialog ref={explanationSheet} className="nx-explanation"><button autoFocus aria-label="Cerrar explicación" onClick={() => explanationSheet.current?.close()}>×</button>{explanation && <><h3>✦ {ref}: {String(explanation.value ?? 'Sin valor')}</h3><p>{explanation.formula ? 'Este resultado se calcula con ' + explanation.formula + '. Se apoya en ' + explanation.precedents.length + ' celdas.' : 'Este valor se introdujo directamente en la hoja; no contiene una fórmula.'}</p><ul>{explanation.precedents.slice(0, 12).map(item => <li key={item.cell}><span>{item.cell}</span><strong>{String(item.value)}</strong></li>)}</ul><button onClick={() => { explanationSheet.current?.close(); onRequest?.('Explícame este número y cómo optimizarlo', context) }}>Seguir con Nexo</button></>}</dialog>
  </section>
}
