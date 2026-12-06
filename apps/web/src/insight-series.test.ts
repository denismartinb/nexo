import assert from 'node:assert/strict'
import { test } from 'node:test'
import { insightSeries } from './ui/insight-series.ts'

const table = (a: string, b: string) => '| Fecha | Ventas |\n| --- | --- |\n' + a + '\n' + b + '\n\nFuente: Facturas'

test('extrae una serie fechada en orden temporal con unidad y fuente explícita', () => {
  const series = insightSeries(table('| 2026-10-03 | 100 € |', '| 2026-10-01 | 80 € |'))
  assert.deepEqual(series?.last, { day: '2026-10-03', value: 100, unit: '€' })
  assert.equal(series?.change, .25)
  assert.equal(series?.source, 'Facturas')
})

test('el cero, las fechas inválidas y las unidades mezcladas no producen tendencias falsas', () => {
  assert.equal(insightSeries(table('| 2026-10-01 | 0 € |', '| 2026-10-02 | 4 € |'))?.change, undefined)
  assert.equal(insightSeries(table('| 2026-11-31 | 1 € |', '| 2026-10-02 | 4 € |')), undefined)
  assert.equal(insightSeries(table('| 2026-10-01 | 1 € |', '| 2026-10-02 | 4 % |')), undefined)
  assert.equal(insightSeries(table('| 2026-10-02 | 1 € |', '| 2026-10-02 | 4 € |')), undefined)
})
