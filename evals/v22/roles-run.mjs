// P26 · Comparativa de la batería por brazos: decide los campeones de los papeles con bucle (plan, investigar, código…).
// Cada brazo fija banderas y una «prueba de papeles» para el usuario de la batería (PUT /v1/me/roles/trial), corre la
// batería P01 y la deshace al acabar. Con los resúmenes, `chooseChampions` escribe evals/roles.json.
//   EVAL_API_URL=… EVAL_TOKEN=… EVAL_FIXTURES=… EVAL_BUDGET_USD=6 EVAL_ARMS=equipo,solo-opus EVAL_CASES=M3-a,M3-e,M1-h EVAL_REPS=2 \
//   EVAL_GCP_PROJECT=mov-dev19 node evals/v22/roles-run.mjs [salida]
// Reglas: calidad antes que coste. Un brazo solo gana si aprueba más; a igualdad, mejor juez; a igualdad, más barato.
// Un brazo cortado por presupuesto o con errores de llamada no cuenta. Las banderas y la prueba se restauran siempre.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { MODE, parseRoles } from '../../packages/contracts/src/router.ts'
import { selectCases } from './cases.mjs'
import { vertexJudge, DEFAULT_JUDGE } from './judge.mjs'
import { httpApi, runBattery } from './run.mjs'

const LOOP = Object.keys(MODE).filter(k => MODE[k] === 'loop' && k !== 'verify')
const opus = effort => Object.fromEntries(LOOP.map(k => [k, [{ model: 'claude-opus-5-5', ...(effort ? { effort } : {}) }]]))

/** Brazos. `roles` = prueba de papeles (null = sin prueba: campeones o priores); `flags` se ponen solo para el brazo. */
export const ARMS = {
  'sin-equipo': { about: 'Como hoy: un hilo, el modelo de la misión', flags: { 'team.live': 'off' }, roles: null },
  'equipo': { about: 'Equipo de modelos con los priores de pickModel', flags: { 'team.live': 'on', 'broker.multi': 'on' }, roles: null },
  'solo-opus': { about: 'Equipo con Opus 5.5 en todos los papeles con bucle, esfuerzo por defecto', flags: { 'team.live': 'on', 'broker.multi': 'on' }, roles: opus() },
  ...Object.fromEntries(['low', 'medium', 'high', 'xhigh'].map(e => ['opus-' + e,
    { about: `Opus 5.5 con esfuerzo ${e} en todos los papeles con bucle`, flags: { 'team.live': 'on', 'broker.multi': 'on' }, roles: opus(e), effort: e }])),
  'sin-verificador': { about: 'Equipo sin verificador (solo el revisor de siempre)', flags: { 'team.live': 'on', 'broker.multi': 'on', 'verify.block': 'off' }, roles: null },
}

/** Resumen de un brazo a partir del resultado de runBattery. */
export function armScore(name, result) {
  const rows = result.rows
  const ok = rows.filter(r => !r.error)
  const scores = ok.map(r => r.judge?.score).filter(s => typeof s === 'number').sort((a, b) => a - b)
  const passes = ok.filter(r => r.pass).length
  const usd = ok.reduce((s, r) => s + (r.usd ?? 0), 0)
  return { arm: name, runs: rows.length, errors: rows.length - ok.length, stopped: result.stopped ?? null, passes,
    passRate: rows.length ? passes / rows.length : 0, falseDone: ok.filter(r => r.falseDone).length,
    judge: scores.length ? scores[Math.floor(scores.length / 2)] : null,
    usd, usdPerPass: passes ? usd / passes : null,
    minutes: ok.length ? ok.reduce((s, r) => s + (r.minutes ?? 0), 0) / ok.length : null }
}

/** Ordena brazos: aprobadas, luego «Hecho» falso (menos), juez y coste. Solo comparables los completos y sin errores. */
export function rankArms(scores) {
  const valid = scores.filter(s => !s.stopped && s.errors === 0 && s.runs > 0)
  return valid.sort((a, b) => b.passRate - a.passRate || a.falseDone - b.falseDone || (b.judge ?? 0) - (a.judge ?? 0) || a.usd / a.runs - b.usd / b.runs)
}

/**
 * Campeones a partir de los brazos. Si gana un brazo con prueba de papeles, sus papeles son los campeones; si gana
 * «equipo», los priores (sin campeones de bucle); si gana «sin-equipo», no se escriben campeones de bucle y se anota que
 * `team.live` no debe encenderse. `calls` trae los campeones de los papeles de llamada única (roles-bench.mjs).
 */
export function chooseChampions(scores, { calls = {}, measuredAt = new Date().toISOString(), source = '' } = {}) {
  const ranked = rankArms(scores)
  const best = ranked[0]
  const roles = { ...(best && ARMS[best.arm]?.roles ? ARMS[best.arm].roles : {}) }
  const notes = {}
  for (const [kind, c] of Object.entries(calls)) if (c?.choice) { roles[kind] = [c.choice]; notes[kind] = c.why }
  const verdict = !best ? 'Ningún brazo completo: no hay campeones de bucle.'
    : best.arm === 'sin-equipo' ? 'Gana un solo hilo: no encender team.live; campeones de bucle sin cambios.'
      : `Gana «${best.arm}» (${best.passes}/${best.runs}, juez ${best.judge ?? '–'}, ${(best.usd / best.runs).toFixed(2)} $ por ejecución).`
  for (const k of LOOP) if (roles[k]) notes[k] ??= verdict
  const file = { version: 1, measuredAt: Object.keys(roles).length ? measuredAt : null, source: [source, verdict].filter(Boolean).join(' · '), roles, notes }
  return { file: parseRoles(file), ranked, verdict }
}

export function markdownArms(report) {
  return [`# P26 · Comparativa por brazos · ${report.startedAt}`, '', `Casos: ${report.cases.join(', ')} · ${report.reps} repeticiones · gasto ${report.spentUsd.toFixed(2)} $ (tope ${report.budgetUsd} $)`, '',
    '| Brazo | Aprobadas | «Hecho» falso | Juez (mediana) | $ total | $ por acierto | Min (media) | Estado |', '|---|---|---|---|---|---|---|---|',
    ...report.scores.map(s => `| ${s.arm} | ${s.passes}/${s.runs} | ${s.falseDone} | ${s.judge ?? '–'} | ${s.usd.toFixed(2)} | ${s.usdPerPass?.toFixed(2) ?? '–'} | ${s.minutes?.toFixed(1) ?? '–'} | ${s.stopped ? 'cortado' : s.errors ? s.errors + ' errores' : 'completo'} |`),
    '', `**Veredicto:** ${report.verdict}`, ''].join('\n')
}

/** Corre los brazos en orden; deshace banderas y prueba de papeles aunque algo falle. */
export async function runArms({ api, arms, cases, reps, fixtures, budgetUsd, spentUsd = 0, judgeCall, log = console.log, battery = runBattery }) {
  const before = (await api('/v1/me/flags')).flags
  const scores = [], results = {}
  let spent = spentUsd
  try {
    for (const name of arms) {
      const arm = ARMS[name]
      if (!arm) throw new Error('Brazo desconocido: ' + name)
      log(`— Brazo ${name}: ${arm.about}`)
      for (const [flag, mode] of Object.entries(arm.flags)) await api('/v1/flags', { method: 'PATCH', body: { name: flag, mode, scope: 'user' } })
      if (arm.roles) await api('/v1/me/roles/trial', { method: 'PUT', body: { arm: name, roles: arm.roles, ttlHours: 12 } })
      else await api('/v1/me/roles/trial', { method: 'DELETE' })
      const result = await battery({ api, cases, reps, fixtures, budgetUsd, spentUsd: spent, judgeCall, log })
      spent = result.spentUsd
      results[name] = result
      scores.push(armScore(name, result))
      if (result.stopped) { log(`Corte por presupuesto en ${name}: ${result.stopped}`); break }
    }
  } finally {
    await api('/v1/me/roles/trial', { method: 'DELETE' }).catch(() => undefined)
    const touched = new Set(arms.flatMap(a => Object.keys(ARMS[a]?.flags ?? {})))
    for (const flag of touched) {
      const prev = (Array.isArray(before) ? before : []).find(f => f.name === flag)
      // Se vuelve a lo que había: si venía del usuario, su modo; si no, se quita la del usuario (null).
      const mode = prev?.source === 'user' ? prev.mode : null
      await api('/v1/flags', { method: 'PATCH', body: { name: flag, mode, scope: 'user' } }).catch(e => log(`! No pude restaurar ${flag}: ${e.message}`))
    }
  }
  return { scores, results, spentUsd: spent }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env
  for (const k of ['EVAL_API_URL', 'EVAL_FIXTURES', 'EVAL_BUDGET_USD']) if (!env[k]) throw new Error('Falta ' + k)
  const arms = (env.EVAL_ARMS || 'equipo,solo-opus,sin-equipo').split(',')
  const caseList = selectCases(env.EVAL_CASES || 'M3-a,M3-e,M1-h')
  const reps = Number(env.EVAL_REPS || 2)
  const budgetUsd = Number(env.EVAL_BUDGET_USD)
  const judgeModel = env.EVAL_JUDGE === 'off' ? null : env.EVAL_JUDGE || DEFAULT_JUDGE
  const credentials = env.GCP_SA_KEY_B64 ? JSON.parse(Buffer.from(env.GCP_SA_KEY_B64, 'base64').toString()) : undefined
  const judgeCall = judgeModel ? vertexJudge({ project: env.EVAL_GCP_PROJECT, model: judgeModel, credentials }) : undefined
  const startedAt = new Date().toISOString()
  const out = process.argv[2] || fileURLToPath(new URL('./out/roles-' + startedAt.replace(/[:.]/g, '-'), import.meta.url))
  const { scores, results, spentUsd } = await runArms({ api: httpApi(env.EVAL_API_URL, env.EVAL_TOKEN), arms, cases: caseList, reps,
    fixtures: env.EVAL_FIXTURES, budgetUsd, spentUsd: Number(env.EVAL_SPENT_USD || 0), judgeCall })
  // Campeones de llamada única, si roles-bench.mjs dejó su informe (EVAL_BENCH=ruta/bench-report.json).
  const calls = env.EVAL_BENCH ? JSON.parse(await readFile(env.EVAL_BENCH, 'utf8')).champions : {}
  const { file, verdict } = chooseChampions(scores, { calls, source: `evals/v22/out/${out.split('/').pop()}` })
  const report = { startedAt, cases: caseList.map(c => c.id), reps, budgetUsd, spentUsd, scores, verdict, judge: judgeModel }
  await mkdir(out, { recursive: true })
  await writeFile(out + '/roles-report.json', JSON.stringify({ ...report, results }, null, 2))
  await writeFile(out + '/roles-report.md', markdownArms(report))
  await writeFile(out + '/roles.json', JSON.stringify(file, null, 2) + '\n')
  console.log(`Informe en ${out} · ${spentUsd.toFixed(2)} $ · ${verdict}\nRevisa ${out}/roles.json y cópialo a evals/roles.json si lo das por bueno.`)
}
