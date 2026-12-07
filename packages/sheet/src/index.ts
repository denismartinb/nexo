/// <reference path="./parser.d.ts" />
import FormulaParser from 'fast-formula-parser'
import { englishFormula } from './es-functions.ts'
import { functions } from './functions.ts'
import type { Cell, CellValue, SheetContent, SheetOp, SheetTab } from '../../contracts/src/editing.ts'

export function parseA1(a1: string) {
  const match = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/i.exec(a1)
  if (!match) throw new Error('Referencia no válida: ' + a1)
  let col = 0
  for (const char of match[1].toUpperCase()) col = col * 26 + char.charCodeAt(0) - 64
  const row = Number(match[2]) - 1
  if (col > 16384 || row >= 1048576) throw new Error('Referencia fuera de la hoja.')
  return { col: col - 1, row }
}
export function columnName(index: number): string {
  let name = ''
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) name = String.fromCharCode(65 + (value - 1) % 26) + name
  return name
}
export function rangeCells(range: string, max = 100000) {
  const [first, last = first] = range.split(':')
  const start = parseA1(first), end = parseA1(last)
  if (end.col < start.col || end.row < start.row || (end.col - start.col + 1) * (end.row - start.row + 1) > max) throw new Error('Rango no válido.')
  const refs: string[] = []
  for (let row = start.row; row <= end.row; row++) for (let col = start.col; col <= end.col; col++) refs.push(columnName(col) + (row + 1))
  return refs
}
export class SheetEngine {
  tabs: SheetTab[]
  private cache = new Map<string, CellValue>()
  private dependents = new Map<string, Set<string>>()
  private reading = new Set<string>()
  private stack: string[] = []
  private parsers: FormulaParser[] = []
  constructor(tabs: SheetTab[]) { this.tabs = tabs }
  value(tab: string, ref: string): CellValue {
    ref = ref.replace(/\$/g, '').toUpperCase()
    const sheet = this.tabs.find(item => item.id === tab || item.name === tab)
    if (!sheet) return '#REF!'
    tab = sheet.id
    const key = tab + '!' + ref
    const parent = this.stack.at(-1)
    if (parent) { const next = this.dependents.get(key) ?? new Set(); next.add(parent); this.dependents.set(key, next) }
    if (this.cache.has(key)) return this.cache.get(key)!
    if (this.reading.has(key)) return '#CIRC!'
    if (this.stack.length > 100) return '#LÍMITE!'
    const cell = sheet.cells[ref]
    if (!cell?.f) return cell?.v ?? null
    this.reading.add(key); this.stack.push(key)
    let value: CellValue
    const read = (sheetName: string | undefined, row: number, col: number) => {
      const value = this.value(sheetName || this.stack.at(-1)!.split('!')[0], columnName(col - 1) + row)
      if (typeof value === 'string' && /^#(?:CIRC|REF|DIV|VALUE|NUM|NAME|ERROR|LÍMITE)/.test(value)) return new FormulaParser.FormulaError(value)
      return value
    }
    // One parser per recursion depth avoids construction on every grid cell,
    // while keeping nested formula evaluation reentrant.
    const parser = this.parsers[this.stack.length] ??= new FormulaParser({
      functions,
      onCell: ({ sheet: name, row, col }: { sheet?: string; row: number; col: number }) => read(name, row, col),
      onRange: ({ sheet: name, from, to }: { sheet?: string; from: { row: number; col: number }; to: { row: number; col: number } }) => {
        if ((to.row - from.row + 1) * (to.col - from.col + 1) > 100000) throw new Error('Rango demasiado grande')
        return Array.from({ length: to.row - from.row + 1 }, (_, y) => Array.from({ length: to.col - from.col + 1 }, (_, x) => read(name, from.row + y, from.col + x)))
      },
    })
    try {
      const pos = parseA1(ref), result = parser.parse(englishFormula(cell.f), { sheet: sheet?.name ?? tab, row: pos.row + 1, col: pos.col + 1 })
      value = typeof result === 'number' ? Number.isFinite(result) ? result : '#NUM!' : typeof result === 'string' || typeof result === 'boolean' ? result : result === null ? null : String(result)
    } catch (error) { value = error instanceof Error && error.message.includes('#') ? error.message.match(/#[A-Z/0-9?!]+/)?.[0] ?? '#ERROR!' : '#ERROR!' }
    finally { this.stack.pop(); this.reading.delete(key) }
    this.cache.set(key, value)
    return value
  }
  set(tab: string, ref: string, cell: Cell) {
    parseA1(ref)
    const sheet = this.tabs.find(item => item.id === tab)
    if (!sheet) throw new Error('Pestaña inexistente.')
    sheet.cells[ref] = cell
    const visit = (key: string, seen = new Set<string>()) => {
      if (seen.has(key)) return
      seen.add(key); this.cache.delete(key)
      for (const dependent of this.dependents.get(key) ?? []) visit(dependent, seen)
    }
    visit(tab + '!' + ref); visit(sheet.name + '!' + ref)
  }
  precedents(tab: string, ref: string) {
    this.value(tab, ref)
    const key = tab + '!' + ref
    return [...this.dependents].filter(([, values]) => values.has(key)).map(([cell]) => ({ cell, value: this.cache.get(cell) ?? this.value(cell.split('!')[0], cell.split('!')[1]) }))
  }
}
export function formatCell(cell: Cell | undefined, value: CellValue) {
  if (value === null) return ''
  if (typeof value === 'boolean') return value ? 'VERDADERO' : 'FALSO'
  if (typeof value !== 'number' || cell?.fmt === 'text') return String(value)
  return new Intl.NumberFormat('es-ES', cell?.fmt === 'eur' ? { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }
    : cell?.fmt === 'pct' ? { style: 'percent', maximumFractionDigits: 2 } : { maximumFractionDigits: cell?.fmt === 'int' ? 0 : 2, minimumFractionDigits: cell?.fmt === 'dec2' ? 2 : 0 }).format(value)
}
export function applySheetOps(content: SheetContent, ops: SheetOp[]): SheetContent {
  const next = structuredClone(content)
  for (const op of ops) {
    if (op.op === 'add_tab') { next.tabs.push({ id: 'tab-' + next.tabs.length, name: op.name, frozenRows: 1, cells: {}, cols: Array.from({ length: 20 }, () => ({ width: 120 })) }); continue }
    const tab = next.tabs.find(tab => tab.id === op.tab)
    if (!tab) throw new Error('Pestaña inexistente.')
    if (op.op === 'set') { parseA1(op.a1); tab.cells[op.a1.toUpperCase()] = op.cell }
    if (op.op === 'insert_col') {
      const at = parseA1(op.at + '1').col
      const shifted: Record<string, Cell> = {}
      for (const [ref, cell] of Object.entries(tab.cells)) {
        const { row, col } = parseA1(ref)
        const destination = columnName(col >= at ? col + 1 : col) + (row + 1)
        parseA1(destination); shifted[destination] = { ...cell }
      }
      tab.cells = shifted; tab.cells[op.at + '1'] = { v: op.header, style: { bold: true } }; tab.cols.splice(at, 0, { width: 120 })
      for (const current of next.tabs) for (const cell of Object.values(current.cells)) if (cell.f) cell.f = shiftFormula(cell.f, at, current.name, tab.name)
    }
    if (op.op === 'sort') {
      const column = parseA1(op.column + '1').col, engine = new SheetEngine(next.tabs), frozen = tab.frozenRows
      const rows = [...new Set(Object.keys(tab.cells).map(ref => parseA1(ref).row).filter(row => row >= frozen))]
      rows.sort((a, b) => {
        const x = engine.value(tab.id, columnName(column) + (a + 1)), y = engine.value(tab.id, columnName(column) + (b + 1))
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), 'es', { numeric: true })) * (op.direction === 'asc' ? 1 : -1)
      })
      const positions = new Map(rows.map((row, index) => [row, index + frozen])), cells: Record<string, Cell> = {}
      for (const [ref, cell] of Object.entries(tab.cells)) {
        const pos = parseA1(ref), destination = positions.get(pos.row) ?? pos.row
        cells[columnName(pos.col) + (destination + 1)] = cell
      }
      tab.cells = cells
    }
    if (op.op === 'cond_format') {
      const engine = new SheetEngine(next.tabs)
      for (const ref of rangeCells(op.range)) {
        const value = engine.value(tab.id, ref), cell = tab.cells[ref]
        if (cell && typeof value === 'number' && (op.rule.type === 'gt' ? value > op.rule.value : value < op.rule.value)) cell.style = { ...cell.style, tone: op.tone }
      }
    }
    if (op.op === 'add_chart') { rangeCells(op.range); parseA1(op.anchor); (next.charts ??= []).push({ tab: op.tab, range: op.range, type: op.type, anchor: op.anchor }) }
  }
  if (next.tabs.length > 30 || JSON.stringify(next).length > 900000) throw new Error('La hoja ha alcanzado su tamaño máximo.')
  return next
}
function shiftFormula(formula: string, at: number, current: string, target: string) {
  const shift = (ref: string) => {
    const pos = parseA1(ref), col = pos.col >= at ? pos.col + 1 : pos.col
    return col > 16383 ? '#REF!' : (ref.startsWith('$') ? '$' : '') + columnName(col) + (ref.match(/\$?\d+$/)?.[0] ?? '')
  }
  return formula.replace(/"(?:[^"]|"")*"|(?<![\w.])(?:(?:'((?:[^']|'')+)'|([A-Z_ÁÉÍÓÚÑ][\w.ÁÉÍÓÚÑ]*))!)?(\$?[A-Z]{1,3}\$?[1-9]\d*)(?::(\$?[A-Z]{1,3}\$?[1-9]\d*))?(?![\w]|\s*\()/gi, (token, quoted: string, plain: string, first: string, last: string) => {
    if (token.startsWith('"') || (quoted?.replace(/''/g, "'") ?? plain ?? current).toLowerCase() !== target.toLowerCase()) return token
    const prefix = token.includes('!') ? token.slice(0, token.indexOf('!') + 1) : ''
    return prefix + shift(first) + (last ? ':' + shift(last) : '')
  })
}
