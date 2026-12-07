import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { missions } from './missions.mjs'

export function prompt(mission) {
  return mission.goal + '\nUsa solo los datos de este enunciado, sin acciones externas. ' +
    'Incluye al final una línea por clave en formato clave=valor, sin unidades ni explicaciones en esas líneas. Claves: ' +
    Object.keys(mission.expected).join(', ') + '.'
}

export const suite = createHash('sha256')
  .update(JSON.stringify(missions.map(m => [m.id, prompt(m), m.expected]))).digest('hex')

export function grade(mission, response) {
  const values = new Map()
  for (const line of response.split(/\r?\n/)) {
    const match = /^\s*[-*]?\s*([a-z_]+)\s*=\s*([^\s]+)\s*$/i.exec(line.replaceAll('`', '').replaceAll('**', ''))
    if (!match) continue
    const key = match[1].toLowerCase()
    const entries = values.get(key) ?? new Set()
    entries.add(match[2].toUpperCase())
    values.set(key, entries)
  }
  return Object.entries(mission.expected).filter(([key, value]) => {
    const candidates = values.get(key)
    return candidates?.size !== 1 || !candidates.has(value.toUpperCase())
  }).map(([key]) => key)
}

export function tokenCost(usage) {
  // Tarifa de referencia Opus 5.5 sin caché: actualizar cuando cambie el precio.
  if (!usage || ![usage.input_tokens, usage.output_tokens].every(n => Number.isSafeInteger(n) && n >= 0)) return null
  return (5 * usage.input_tokens + 25 * usage.output_tokens) / 1_000_000
}

export async function run(execute, { mode, model, digest = null, selected = missions, after } = {}) {
  const started = performance.now()
  const results = []
  for (const mission of selected) {
    const begin = performance.now()
    try {
      const { text, costUsd, reference } = await execute(prompt(mission), mission.id)
      const failedCriteria = grade(mission, text)
      results.push({ id: mission.id, success: failedCriteria.length === 0, failedCriteria, costUsd, reference })
    } catch (error) {
      results.push({ id: mission.id, success: false, failedCriteria: Object.keys(mission.expected),
        error: error.code ?? 'execution_error', costUsd: null, reference: error.reference })
    }
    results.at(-1).durationMs = Math.round(performance.now() - begin)
  }
  if (after) await after(results)
  const successes = results.filter(item => item.success).length
  const measured = results.filter(item => Number.isFinite(item.costUsd))
  return { version: 1, suite, mode, model, digest, generatedAt: new Date().toISOString(),
    total: results.length, successes, successRate: successes / results.length,
    estimatedCostUsd: measured.reduce((sum, item) => sum + item.costUsd, 0),
    costCoverage: measured.length, durationMs: Math.round(performance.now() - started), results }
}
