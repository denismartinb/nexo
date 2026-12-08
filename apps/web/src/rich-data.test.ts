import assert from 'node:assert/strict'
import test from 'node:test'
import { csvText, numericCell, numericColumns, primaryMetric, safeLink } from './rich-data.ts'
import { readReport } from './brisa/report.ts'

test('la comparación prioriza el total mensual y conserva la recomendación encima del detalle', () => {
  const columns = numericColumns(['Plan', 'Cuota 5/12', 'Total anual', 'TOTAL mensual'],
    [['A', '5 €', '630 €', '52,50 €'], ['B', '12 €', '594 €', '49,50 €']])
  assert.equal(primaryMetric(columns)?.heading, 'TOTAL mensual')
  assert.equal(primaryMetric(columns.slice(0, 1))?.heading, 'Cuota 5/12')
  const report = readReport('**Cálculo**\n\nMétodo: se suman las cuotas.\n\n| Plan | Total |\n| --- | --- |\n| B | 49,50 € |\n\n**Recomendación:** elige B por 49,50 € al mes.', 'Compara el coste')
  assert.equal(report?.description, '**Recomendación:** elige B por 49,50 € al mes.')
})

test('los gráficos conservan unidades, negativos y separadores sin adivinar miles ambiguos', () => {
  for (const [text, value, unit] of [['1.234,50 €', 1234.5, '€'], ['$1,234.50', 1234.5, '$'], ['-12,5%', -12.5, '%'], ['1 200', 1200, ''], ['0', 0, '']] as const) assert.deepEqual(numericCell(text), { value, unit })
  for (const text of ['1.234', '1,234', '1 2', '12 usuarios', 'Infinity', '1.2.30', '=1+1']) assert.equal(numericCell(text), undefined, text)
  assert.deepEqual(numericColumns(['Plan', 'Precio'], [['A', '10 €'], ['B', '12 $']]), [])
  assert.deepEqual(numericColumns(['Plan', 'Precio'], [['A', '10 €'], ['B', '12 EUR']]), [{ index: 1, heading: 'Precio' }])
})

test('el informe de noticias resume el titular y las cifras, no los metadatos', () => {
  const report = readReport('## Noticias de hoy\n\n**Periodo:** 7 de diciembre\n\n| Titular | Impacto | Fuente |\n| --- | --- | --- |\n| El ayuntamiento abre dos bibliotecas | 120 plazas nuevas | Boletín |\n\nFuentes: boletín municipal', 'Resume las noticias')
  assert.equal(report?.description, '**El ayuntamiento abre dos bibliotecas** — 120 plazas nuevas')
  const prose = readReport('## Noticias\n\n**Fuentes:** boletín\n\nSe habilitan 120 plazas.\n\n| Dato | Valor |\n| --- | --- |\n| Plazas | 120 |', 'Noticias')
  assert.equal(prose?.description, 'Se habilitan 120 plazas.')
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

test('el resumen de cláusulas citadas conserva el día de vencimiento de la tabla', () => {
  const text = '## Contrato\n\nPaga antes del día 5.\n\n| Tema | Qué dice | Qué implica para ti | Página |\n' +
    '| --- | --- | --- | --- |\n| Renta | 700 € al mes | Pago mensual | 7 |\n' +
    '| Vencimiento | Día 5 de cada mes | Paga como tarde el día 5 | 7 |'
  const report = readReport(text, 'Resume el contrato adjunto')
  assert.equal(report?.description, 'Renta: 700 € al mes (pág. 7) · Vencimiento: Día 5 de cada mes (pág. 7)')
  assert.equal(report?.table.rows[1][2], 'Paga como tarde el día 5')
})

test('la exportación tabular conserva el texto y los importes sin marcadores Markdown', () => {
  assert.equal(csvText(['**Categoría**', '_Importe_'], [
    ['Alquiler', '600 €'],
    ['**TOTAL**', '**785 €**'],
    ['[Fuente](https://example.com/)', '`=SUM(A1)`'],
  ]), '\uFEFF"Categoría","Importe"\r\n"Alquiler","600 €"\r\n"TOTAL","785 €"\r\n"Fuente (https://example.com/)","\'=SUM(A1)"')
})
