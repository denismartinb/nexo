import ExcelJS from 'exceljs'
import { columnName, parseA1, SheetEngine } from '../../../packages/sheet/src/index.ts'
import { englishFormula } from '../../../packages/sheet/src/es-functions.ts'
import { sheetContent } from './editing-schema.ts'

/** A checked, server-side export for ArtifactExporter; no client-controlled HTML. */
export async function exportSheet(content: unknown, format: 'xlsx' | 'csv'): Promise<Buffer> {
  const { tabs } = sheetContent.parse(content), engine = new SheetEngine(tabs)
  if (format === 'csv') {
    const tab = tabs[0], positions = Object.keys(tab.cells).map(parseA1)
    const rows = positions.reduce((max, p) => Math.max(max, p.row + 1), 1), cols = positions.reduce((max, p) => Math.max(max, p.col + 1), 1)
    if (rows * cols > 200000) throw new Error('La selección es demasiado grande para CSV.')
    const quote = (value: unknown) => '"' + String(value ?? '').replace(/^[\s]*[=+@-]/, "'$&").replace(/"/g, '""') + '"'
    return Buffer.from('\uFEFF' + Array.from({ length: rows }, (_, row) => Array.from({ length: cols }, (_, col) => quote(engine.value(tab.id, columnName(col) + (row + 1)))).join(';')).join('\r\n'))
  }
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'Nexo'; workbook.calcProperties.fullCalcOnLoad = true
  const names = new Set<string>()
  for (const tab of tabs) {
    let name = tab.name.replace(/[\\/*?:\[\]]/g, '-').slice(0, 26) || 'Hoja'
    while (names.has(name.toLowerCase())) name = name.slice(0, 26) + '-' + names.size
    names.add(name.toLowerCase())
    const sheet = workbook.addWorksheet(name)
    sheet.views = [{ state: 'frozen', ySplit: tab.frozenRows }]
    sheet.columns = tab.cols.map(col => ({ width: col.width / 7 }))
    for (const [ref, cell] of Object.entries(tab.cells)) {
      parseA1(ref)
      const target = sheet.getCell(ref), value = engine.value(tab.id, ref)
      target.value = cell.f ? { formula: englishFormula(cell.f), result: value ?? undefined } : cell.v
      if (cell.fmt) target.numFmt = ({ eur: '#,##0.00 "€"', pct: '0.00%', int: '#,##0', dec2: '#,##0.00', date: 'dd/mm/yyyy', text: '@' })[cell.fmt]
      if (cell.style?.bold) target.font = { bold: true }
    }
  }
  return Buffer.from(await workbook.xlsx.writeBuffer())
}
