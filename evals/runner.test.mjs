import assert from 'node:assert/strict'
import test from 'node:test'
import { gate } from './gate.mjs'
import { missions } from './missions.mjs'
import { grade, prompt, run, suite, tokenCost } from './runner.mjs'

test('hay 30 misiones únicas con criterios que no se revelan en el prompt', () => {
  assert.equal(missions.length, 30)
  assert.equal(new Set(missions.map(m => m.id)).size, 30)
  for (const mission of missions) {
    assert.ok(Object.keys(mission.expected).length > 0)
    for (const [key, value] of Object.entries(mission.expected)) assert.ok(!prompt(mission).includes(key + '=' + value))
  }
})

test('grado exacto: admite Markdown, distingue valores parciales y rechaza contradicciones', () => {
  const mission = { expected: { saldo: '660', reserva: '225' } }
  assert.deepEqual(grade(mission, '  - `saldo=660`\n**reserva=225**'), [])
  assert.deepEqual(grade(mission, 'saldo=6600\nreserva=225\nreserva=250'), ['saldo', 'reserva'])
  assert.deepEqual(grade(mission, 'saldo=660\nreserva=225\nreserva=225'), [])
})

test('informe conserva fallos y marca la cobertura de costes', async () => {
  const report = await run(async (_, id) => {
    if (id === 'inventory') throw Object.assign(new Error('no publicar'), { code: 'http_503' })
    return { text: 'reserva=225\nsaldo=660', costUsd: tokenCost({ input_tokens: 1000, output_tokens: 2000 }) }
  }, { mode: 'dev', selected: missions.slice(0, 2) })
  assert.equal(report.successRate, 0.5)
  assert.equal(report.costCoverage, 1)
  assert.equal(report.estimatedCostUsd, 0.055)
  assert.equal(report.results[1].error, 'http_503')
  assert.equal(report.results[1].costUsd, null)
  assert.ok(report.durationMs >= 0)
})

const digest = 'sha256:' + 'a'.repeat(64)
const now = Date.parse('2026-01-01T12:00:00Z')
const fixture = (successes, overrides) => ({ digest, version: 1, suite, mode: 'dev', model: 'claude-opus-5-5',
  total: 30, successes, successRate: successes / 30, generatedAt: new Date(now).toISOString(),
  results: missions.map(({ id }, i) => ({ id, success: i < successes })), ...overrides })

test('permite una caída de 1/30 y bloquea 2/30 aunque ambos informes sean completos', () => {
  assert.equal(gate(fixture(29), fixture(30), digest, now), 100 / 30)
  assert.throws(() => gate(fixture(28), fixture(30), digest, now), /6\.67 puntos/)
})

test('la puerta falla cerrada con otra imagen, muestra Vertex, otro conjunto, o informe caducado o alterado', () => {
  for (const candidate of [
    fixture(30, { digest: 'sha256:' + 'b'.repeat(64) }),
    fixture(30, { mode: 'vertex' }),
    fixture(30, { suite: 'otro' }),
    fixture(30, { generatedAt: new Date(now - 49 * 3600 * 1000).toISOString() }),
    fixture(30, { successRate: 0.75 }),
    fixture(30, { total: 4 }),
  ]) assert.throws(() => gate(candidate, fixture(30), digest, now))
})
