import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reminderWidget } from './reminder-widget.ts'

test('el widget BTC muestra el resultado en USD y EUR, no la instrucción de consulta', () => {
  const widget = reminderWidget('Consulta el precio actual del bitcoin en USD y EUR en fuentes HTTPS fiables',
    '## Bitcoin ahora\n**USD:** 96.437,50 USD\n**EUR:** 89.230,10 EUR\nFuente: [Coinbase](https://example.com/2026/12/7)')
  assert.equal(widget.title, 'Bitcoin · BTC')
  assert.deepEqual(widget.metrics, [{ label: 'USD', value: '96.437,50' }, { label: 'EUR', value: '89.230,10' }])
})

test('conserva ceros, formatos y unidades explícitas en tablas sin convertir importes', () => {
  assert.deepEqual(reminderWidget('Saldo', '| Cuenta | USD | EUR |\n| --- | --- | --- |\n| Ahorro | **0** | **9,876.54** |').metrics,
    [{ label: 'USD', value: '0' }, { label: 'EUR', value: '9,876.54' }])
  assert.deepEqual(reminderWidget('Bitcoin', 'Precio actual: **$96,437.50**').metrics, [{ label: '$', value: '96,437.50' }])
  assert.deepEqual(reminderWidget('Bitcoin', '**USD:** 96,437.50').metrics, [{ label: 'USD', value: '96,437.50' }])
})

test('sin cifras fiables conserva el resultado y no convierte objetivos o fechas en precios', () => {
  const widget = reminderWidget('Consulta mis tareas pendientes', 'Tienes una cita con Ana mañana a las 10:30.')
  assert.equal(widget.title, 'Último resultado')
  assert.match(widget.text, /cita con Ana/)
  assert.deepEqual(widget.metrics, [])
  assert.deepEqual(reminderWidget('Bitcoin', 'No he podido verificar el precio.\nPrecio anterior: 90.000 USD.').metrics, [])
  assert.deepEqual(reminderWidget('Bitcoin', 'Objetivo: 100.000 USD\n```\nUSD 1234\n```\n[Fuente](https://example.com/95000USD)').metrics, [])
  assert.deepEqual(reminderWidget('Bitcoin', '| Momento | USD |\n| --- | --- |\n| Ayer | 100.000 |\n| Ahora | 96.437,50 |').metrics,
    [{ label: 'USD', value: '96.437,50' }])
  assert.deepEqual(reminderWidget('Bitcoin', '| Activo | Máximo |\n| --- | --- |\n| BTC | 100.000 USD |').metrics, [])
})
