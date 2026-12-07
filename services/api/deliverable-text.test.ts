import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeDeliverable, publicDeliverable } from './deliverable-text.ts'

test('convierte un informe JSON cercado con información y fuentes en una tabla Markdown', async () => {
  const data = { title: 'Precios del fútbol de Movistar', description: 'Oferta de televisión.', table: {
    headers: ['Paquete', 'Precio'], rows: [['Todo el fútbol', '45 €/mes']],
  }, note: 'Consulta las condiciones.', sources: ['https://www.movistar.es/'] }
  const result = await publicDeliverable('Aquí tienes la tabla:\n```json\n' + JSON.stringify(data) + '\n```', async () => assert.fail('No necesita reintento'))
  assert.match(result, /^# Precios del fútbol de Movistar/)
  assert.match(result, /\| Todo el fútbol \| 45 €\/mes \|/)
  assert.match(result, /Consulta las condiciones/)
  assert.ok(result.includes('[www.movistar.es](https://www.movistar.es/)'))
  assert.ok(!result.includes('```'))
})

test('convierte gráficos y reintenta una sola vez cuando el esquema no encaja', async () => {
  assert.match(normalizeDeliverable('{"title":"Ventas","points":[{"label":"A","value":1},{"label":"B","value":2}]}')!, /^<!-- nexo:chart -->/)
  let attempts = 0
  assert.equal(await publicDeliverable('{"extra":"dato interno"}', async () => {
    attempts++
    return 'Aquí tienes el resumen.'
  }), 'Aquí tienes el resumen.')
  assert.equal(attempts, 1)
  assert.equal(await publicDeliverable('```json\n{', async () => '["dato interno"]'), 'No he podido preparar el resultado en un formato legible.')
  assert.equal(normalizeDeliverable('```js\nconst x = {}\n```'), '```js\nconst x = {}\n```')
})
