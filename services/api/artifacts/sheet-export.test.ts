import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import ExcelJS from 'exceljs'
import { exportSheet } from './sheet-export.ts'
const content = { tabs: [{ id: 's', name: 'Presupuesto', frozenRows: 1, cols: [{ width: 140 }], cells: { A1: { v: '=CMD()' }, A2: { v: 100 }, A3: { v: null, f: '=SUMA(A2;50)', fmt: 'eur' } } }] }
test('XLSX round trip preserves formula, cached value, format and frozen header', async () => {
  const bytes = await exportSheet(content, 'xlsx'), book = new ExcelJS.Workbook()
  await book.xlsx.load(bytes as unknown as ExcelJS.Buffer)
  const sheet = book.worksheets[0]
  assert.equal(sheet.getCell('A1').value, '=CMD()')
  assert.equal(sheet.getCell('A3').formula, 'SUM(A2,50)')
  assert.equal(sheet.getCell('A3').result, 150)
  assert.equal(sheet.views[0].state, 'frozen')
  assert.match(sheet.getCell('A3').numFmt, /€/)
})
test('CSV uses BOM and neutralizes formula injection in literal values', async () => {
  const csv = (await exportSheet(content, 'csv')).toString()
  assert.equal(csv.charCodeAt(0), 0xfeff); assert.match(csv, /"'=CMD\(\)"/); assert.match(csv, /"150"/)
})
