import { useRef, useState } from 'react'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import { columnName, formatCell, parseA1, SheetEngine } from '../../../../packages/sheet/src/index'
import type { SheetTab } from '../../../../packages/contracts/src/editing'

export function SheetGrid({ tab, engine, selection, onSelect, onEdit, onColumn, changed, disabled }: {
  tab: SheetTab; engine: SheetEngine; selection: string; onSelect: (range: string) => void; onEdit: (ref: string) => void; onColumn: (col: number) => void; changed: string[]; disabled?: boolean
}) {
  const scroll = useRef<HTMLDivElement>(null), dragging = useRef<string | undefined>(undefined)
  const maxRow = Math.max(99, ...Object.keys(tab.cells).map(ref => parseA1(ref).row)) + 20
  const cols = Math.max(20, tab.cols.length)
  const rows = useVirtualizer({ count: maxRow, getScrollElement: () => scroll.current, estimateSize: () => 30, overscan: 6, rangeExtractor: range => [...new Set([...Array.from({ length: tab.frozenRows }, (_, i) => i), ...defaultRangeExtractor(range)])].sort((a, b) => a - b) })
  const columns = useVirtualizer({ count: cols, getScrollElement: () => scroll.current, estimateSize: col => tab.cols[col]?.width ?? 110, overscan: 2, horizontal: true })
  const [focus, setFocus] = useState('A1')
  const resizing = useRef(false)
  const parts = selection.split(':'), first = parseA1(parts[0]), last = parseA1(parts[1] ?? parts[0])
  const selected = (r: number, c: number) => r >= first.row && r <= last.row && c >= first.col && c <= last.col
  function key(event: React.KeyboardEvent) {
    if (disabled) return
    const pos = parseA1(focus)
    const delta = ({ ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Tab: [0, event.shiftKey ? -1 : 1] } as Record<string, number[]>)[event.key]
    if (delta) {
      event.preventDefault(); const r = Math.max(0, Math.min(maxRow - 1, pos.row + delta[0])), c = Math.max(0, Math.min(cols - 1, pos.col + delta[1])), ref = columnName(c) + (r + 1)
      setFocus(ref); onSelect(ref); rows.scrollToIndex(r); columns.scrollToIndex(c)
    } else if (event.key === 'Enter' || event.key === 'F2') { event.preventDefault(); onEdit(focus) }
  }
  return <div ref={scroll} className="nx-sheet-grid" role="grid" tabIndex={0} aria-label={tab.name} aria-rowcount={maxRow + 1} aria-colcount={cols + 1} aria-activedescendant={'cell-' + tab.id + '-' + focus} onKeyDown={key} onPointerUp={() => { dragging.current = undefined; resizing.current = false }} onPointerCancel={() => { dragging.current = undefined; resizing.current = false }} onPointerLeave={() => { if (!resizing.current) dragging.current = undefined }} onPointerMove={event => {
    if (!resizing.current || !scroll.current) return
    const box = scroll.current.getBoundingClientRect(), x = event.clientX - box.left + scroll.current.scrollLeft - 36, y = event.clientY - box.top + scroll.current.scrollTop - 30
    const col = columns.getVirtualItems().find(col => col.start <= x && col.end > x)?.index ?? first.col, row = Math.max(0, Math.min(maxRow - 1, Math.floor(y / 30)))
    const anchor = parseA1(dragging.current ?? parts[0])
    onSelect(columnName(Math.min(anchor.col, col)) + (Math.min(anchor.row, row) + 1) + ':' + columnName(Math.max(anchor.col, col)) + (Math.max(anchor.row, row) + 1))
  }}>
    <div style={{ width: columns.getTotalSize() + 36, minHeight: '100%' }}>
      <div className="nx-sheet-head" role="row"><span className="nx-sheet-corner" role="columnheader" />{columns.getVirtualItems().map(col => <button key={col.key} role="columnheader" style={{ position: 'absolute', left: col.start + 36, width: col.size }} onContextMenu={event => { event.preventDefault(); onColumn(col.index) }} onClick={() => onColumn(col.index)}>{columnName(col.index)}</button>)}</div>
      <div style={{ height: rows.getTotalSize(), position: 'relative' }}>{rows.getVirtualItems().map(row => <div role="row" aria-rowindex={row.index + 2} key={row.key} className="nx-sheet-row" style={{ position: row.index < tab.frozenRows ? 'sticky' : 'absolute', top: row.index < tab.frozenRows ? 30 + row.index * 30 : row.start, height: row.size, width: '100%', ...(row.index < tab.frozenRows ? { zIndex: 3 } : {}) }}>
        <span role="rowheader" className="nx-sheet-row-number">{row.index + 1}</span>
        {columns.getVirtualItems().map(col => {
          const ref = columnName(col.index) + (row.index + 1), cell = tab.cells[ref], value = engine.value(tab.id, ref), isSelected = selected(row.index, col.index), animationIndex = changed.indexOf(ref)
          return <div role="gridcell" aria-selected={isSelected} id={'cell-' + tab.id + '-' + ref} key={col.key} className={['nx-sheet-cell', isSelected ? 'is-selected' : '', cell?.style?.bold || row.index === 0 ? 'is-bold' : '', cell?.style?.tone ? 'tone-' + cell.style.tone : '', typeof value === 'number' ? 'is-number' : '', animationIndex >= 0 ? 'is-changed' : ''].join(' ')} style={{ left: col.start + 36, width: col.size, animationDelay: Math.min(20, animationIndex) * 80 + 'ms' }}
            onPointerDown={() => { dragging.current = ref; setFocus(ref); onSelect(ref) }} onPointerEnter={() => { if (dragging.current && !resizing.current) { const a = parseA1(dragging.current), b = parseA1(ref); onSelect(columnName(Math.min(a.col, b.col)) + (Math.min(a.row, b.row) + 1) + ':' + columnName(Math.max(a.col, b.col)) + (Math.max(a.row, b.row) + 1)) } }} onDoubleClick={() => !disabled && onEdit(ref)}>{formatCell(cell, value)}{row.index === last.row && col.index === last.col && <button className="nx-range-handle" aria-label="Ampliar selección" onPointerDown={event => { event.stopPropagation(); dragging.current = parts[0]; resizing.current = true; event.currentTarget.setPointerCapture(event.pointerId) }} />}</div>
        })}
      </div>)}</div>
    </div>
  </div>
}
