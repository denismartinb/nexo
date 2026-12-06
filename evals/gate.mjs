import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { missions } from './missions.mjs'
import { suite } from './runner.mjs'

function validate(report, label) {
  if (report?.version !== 1 || report.mode !== 'dev' || report.suite !== suite || report.model !== 'claude-opus-5-5' ||
      !/^sha256:[a-f0-9]{64}$/.test(report.digest) || report.total !== missions.length ||
      !Array.isArray(report.results) || report.results.length !== missions.length ||
      report.results.some((item, i) => item.id !== missions[i].id || typeof item.success !== 'boolean') ||
      report.successes !== report.results.filter(item => item.success).length ||
      report.successRate !== report.successes / report.total || !Number.isFinite(Date.parse(report.generatedAt))) {
    throw new Error('Informe incompatible o incompleto: ' + label)
  }
}

export function gate(candidate, baseline, digest, now = Date.now()) {
  validate(candidate, 'dev')
  validate(baseline, 'base')
  if (candidate.digest !== digest) throw new Error('El digest solicitado no tiene una evaluación dev válida.')
  const age = now - Date.parse(candidate.generatedAt)
  if (age < 0 || age > 48 * 3600 * 1000) throw new Error('El informe dev debe tener menos de 48 horas.')
  if (Date.parse(baseline.generatedAt) > Date.parse(candidate.generatedAt)) throw new Error('El informe base no puede ser posterior al candidato.')
  const delta = (baseline.successes - candidate.successes) * 100
  const drop = delta / candidate.total
  if (delta > 5 * candidate.total) throw new Error('Promoción bloqueada: caída de ' + drop.toFixed(2) + ' puntos porcentuales.')
  return drop
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [candidateFile, baselineFile, digest] = process.argv.slice(2)
  const [candidate, baseline] = await Promise.all([candidateFile, baselineFile].map(async file => JSON.parse(await readFile(file, 'utf8'))))
  const drop = gate(candidate, baseline, digest)
  console.log('Promoción apta: caída de ' + drop.toFixed(2) + ' puntos porcentuales.')
}
