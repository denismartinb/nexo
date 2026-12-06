import assert from 'node:assert/strict'
import test from 'node:test'
import { csvText, numericCell, numericColumns, safeLink } from './rich-data.ts'

test('los gráficos conservan unidades, negativos y separadores sin adivinar miles ambiguos', () => {
  for (const [text, value, unit] of [['1.234,50 €', 1234.5, '€'], ['$1,234.50', 1234.5, '$'], ['-12,5%', -12.5, '%'], ['1 200', 1200, ''], ['0', 0, '']] as const) assert.deepEqual(numericCell(text), { value, unit })
  for (const text of ['1.234', '1,234', '1 2', '12 usuarios', 'Infinity', '1.2.30', '=1+1']) assert.equal(numericCell(text), undefined, text)
  assert.deepEqual(numericColumns(['Plan', 'Precio'], [['A', '10 €'], ['B', '12 $']]), [])
  assert.deepEqual(numericColumns(['Plan', 'Precio'], [['A', '10 €'], ['B', '12 EUR']]), [{ index: 1, heading: 'Precio' }])
})

test('la exportación CSV no activa fórmulas ni rompe comillas y saltos de línea', () => {
  const csv = csvText(['Nombre', 'Valor'], [['=HYPERLINK("https://example.com")', '-12'], ['@SUM(A1)', 'uno\ndos']])
  assert.ok(csv.startsWith('\uFEFF'))
  assert.ok(csv.includes('"\'=HYPERLINK(""https://example.com"")"'))
  assert.ok(csv.includes('"\'@SUM(A1)"'))
  assert.ok(csv.includes('"-12"'))
  assert.ok(csv.includes('"uno\ndos"'))
  assert.equal(safeLink('javascript:alert(1)'), undefined)
  assert.equal(safeLink('https://user:password@example.com'), undefined)
})
