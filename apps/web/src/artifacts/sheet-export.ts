import type { SheetTab } from '../../../../packages/contracts/src/editing'
import { SheetEngine, parseA1 } from '../../../../packages/sheet/src/index'
import { englishFormula } from '../../../../packages/sheet/src/es-functions'

export function downloadBlob(blob: Blob, name: string) {
  const href = URL.createObjectURL(blob), link = document.createElement('a')
  link.href = href; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(href), 10000)
}
const safeName = (name: string) => name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').slice(0, 80) || 'Nexo'
export async function exportExcel(tabs: SheetTab[], title: string) {
  const { Workbook } = await import('exceljs'), workbook = new Workbook(), engine = new SheetEngine(tabs)
  workbook.creator = 'Nexo'
  for (const [index, tab] of tabs.entries()) {
    const sheet = workbook.addWorksheet(tab.name.replace(/[\\/*?:\[\]]/g, '-').slice(0, 31) || 'Hoja ' + (index + 1))
    sheet.views = [{ state: 'frozen', ySplit: tab.frozenRows }]
    sheet.columns = tab.cols.map(col => ({ width: col.width / 7 }))
    for (const [ref, data] of Object.entries(tab.cells)) {
      parseA1(ref)
      const cell = sheet.getCell(ref), value = engine.value(tab.id, ref)
      cell.value = data.f ? { formula: englishFormula(data.f), result: value ?? undefined } : data.v
      if (data.fmt) cell.numFmt = ({ eur: '#,##0.00 "€"', pct: '0.00%', int: '#,##0', dec2: '#,##0.00', date: 'dd/mm/yyyy', text: '@' })[data.fmt]
      if (data.style?.bold) cell.font = { bold: true }
    }
  }
  workbook.calcProperties.fullCalcOnLoad = true
  downloadBlob(new Blob([await workbook.xlsx.writeBuffer() as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), safeName(title) + '.xlsx')
}
export function exportCsv(tab: SheetTab, title: string) {
  const engine = new SheetEngine([tab]), positions = Object.keys(tab.cells).map(parseA1)
  const rows = Math.max(0, ...positions.map(p => p.row)) + 1, cols = Math.max(0, ...positions.map(p => p.col)) + 1
  if (rows * cols > 200000) throw new Error('La selección es demasiado grande para CSV.')
  const quote = (value: unknown) => '"' + String(value ?? '').replace(/^[=+@-]/, "'$&").replace(/"/g, '""') + '"'
  const records = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => {
    let name = '', value = c + 1
    while (value) { name = String.fromCharCode(65 + (value - 1) % 26) + name; value = Math.floor((value - 1) / 26) }
    return quote(engine.value(tab.id, name + (r + 1)))
  }).join(';')).join('\r\n')
  downloadBlob(new Blob(['\uFEFF' + records], { type: 'text/csv;charset=utf-8' }), safeName(title) + '.csv')
}
