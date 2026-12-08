// Driver de la batería P01 contra un Nexo desplegado (dev19) o local. Uso:
//   EVAL_API_URL=https://… EVAL_TOKEN=… EVAL_FIXTURES=https://… EVAL_BUDGET_USD=10 \
//   EVAL_CASES=QA20,M1,M3 EVAL_REPS=3 EVAL_MISSION_CAP_USD=1.5 EVAL_SPENT_USD=0 EVAL_GCP_PROJECT=mov-dev19 node evals/v22/run.mjs
// EVAL_SPENT_USD: lo ya gastado en tandas anteriores (el tope de 30 $ es del total). EVAL_JUDGE=off apaga el juez.
// Escribe report.json y report.md en EVAL_OUT (por defecto evals/v22/out/<fecha>).
// Corta antes de empezar un caso si lo gastado más el tope de ese caso superaría EVAL_BUDGET_USD.
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { resolveGoal, selectCases } from './cases.mjs'
import { evaluate, said } from './checks.mjs'
import { judge as judgeCase, vertexJudge, DEFAULT_JUDGE } from './judge.mjs'

const SETTLED = ['completed', 'failed', 'cancelled', 'waiting_user', 'paused']

export function httpApi(base, token, fetchImpl = fetch) {
  return async (path, { method = 'GET', body, headers } = {}) => {
    const res = await fetchImpl(base.replace(/\/$/, '') + path, { method, redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), 'Content-Type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    if (!res.ok) throw Object.assign(new Error(`${method} ${path} → ${res.status}`), { status: res.status })
    return res.json()
  }
}

async function settle(api, id, { until, pollMs, sleep, afterSeq = 0 }) {
  for (;;) {
    const m = await api('/v1/missions/' + id)
    const replied = m.events?.some(e => e.seq > afterSeq && e.type === 'message.completed' && e.role === 'assistant')
    if (SETTLED.includes(m.state) && (afterSeq === 0 || replied)) return { m, timedOut: false }
    if (Date.now() >= until) return { m, timedOut: true }
    await sleep(pollMs)
  }
}

/** Ejecuta un caso una vez y devuelve la ejecución que consumen checks.mjs y judge.mjs. */
export async function runOnce(api, c, { fixtures, pollMs = 5_000, sleep = delay, today } = {}) {
  const startedAt = Date.now()
  const until = startedAt + c.limits.minutes * 60_000 * 1.5
  const routinesBefore = (await api('/v1/routines')).map(r => r.id)
  const missionsBefore = new Set((await api('/v1/missions')).missions.map(m => m.id))
  const created = await api('/v1/missions', { method: 'POST', headers: { 'Idempotency-Key': randomUUID() },
    body: { goal: resolveGoal(c, fixtures), attachments: [] } })
  let { m, timedOut } = await settle(api, created.id, { until, pollMs, sleep })
  // Tanda 1c: M3-a y M3-b se quedaban en «¿Empezamos con esta ficha?». Una persona pulsaría «Empezar»: el driver también,
  // y lo apunta (`started`) para que el informe diga que hubo que confirmar.
  const started = []
  for (let i = 0; i < 2 && !timedOut && m.state === 'waiting_user'; i++) {
    const listed = await api('/v1/attention')
    const open = (Array.isArray(listed) ? listed : listed.items ?? []).find(a => a.missionId === created.id && a.state === 'open' &&
      /^(plan|ficha)-start-/.test(a.id) && a.options?.some(o => o.id === 'start'))
    if (!open) break
    const afterSeq = Math.max(0, ...(m.events ?? []).map(e => e.seq))
    await api(`/v1/attention/${open.id}/resolve`, { method: 'POST', headers: { 'Idempotency-Key': randomUUID() }, body: { choice: 'start' } })
    started.push(open.id)
    ;({ m, timedOut } = await settle(api, created.id, { until, pollMs, sleep, afterSeq }))
  }
  const replies = []
  for (const text of c.followUps ?? []) {
    if (timedOut) { replies.push(''); continue }
    const afterSeq = Math.max(0, ...(m.events ?? []).map(e => e.seq))
    await api(`/v1/missions/${created.id}/messages`, { method: 'POST', body: { text } })
    ;({ m, timedOut } = await settle(api, created.id, { until, pollMs, sleep, afterSeq }))
    replies.push(m.events.filter(e => e.seq > afterSeq && e.type === 'message.completed' && e.role === 'assistant').map(e => e.text).join('\n'))
  }
  const [routines, missionsAfter, attention] = await Promise.all([api('/v1/routines'), api('/v1/missions'), api('/v1/attention')])
  const { events = [], artifacts = [], ...mission } = m
  return { case: c, mission, events, artifacts, routines, routinesBefore, replies, started, startedAt, fixtures, today,
    durationMs: Date.now() - startedAt, timedOut,
    missionsCreated: missionsAfter.missions.filter(x => !missionsBefore.has(x.id)).length,
    attention: (Array.isArray(attention) ? attention : attention.items ?? []).filter(a => a.missionId === created.id && a.state === 'open') }
}

/** Deja la cuenta como estaba: cancela lo que siga vivo y apaga las rutinas creadas. Nunca borra nada. */
async function cleanup(api, run) {
  if (!['completed', 'failed', 'cancelled'].includes(run.mission.state))
    await api(`/v1/missions/${run.mission.id}/cancel`, { method: 'POST', body: {} }).catch(() => {})
  for (const r of run.routines.filter(r => !run.routinesBefore.includes(r.id) && r.active))
    await api(`/v1/automations/${r.id}/state`, { method: 'POST', body: { active: false } }).catch(() => {})
}

/**
 * `missionCapUsd`: presupuesto por misión fijado en el servidor (NEXO_RUNNER_MISSION_BUDGET_CENTS). La reserva antes de
 * cada caso es el menor entre ese tope y el del plan, porque el servidor no deja gastar más.
 */
export async function runBattery({ api, cases, reps = 3, fixtures, budgetUsd, spentUsd = 0, missionCapUsd = Infinity, judgeCall, log = console.log, ...opts }) {
  const rows = []
  let spent = spentUsd, stopped = null
  outer: for (const c of cases) for (let rep = 1; rep <= reps; rep++) {
    const reserve = Math.min(c.limits.usd, missionCapUsd)
    if (spent + reserve > budgetUsd) { stopped = `${c.id} #${rep}: ${spent.toFixed(2)} $ + reserva ${reserve} $ > ${budgetUsd} $`; break outer }
    let row
    try {
      const run = await runOnce(api, c, { fixtures, ...opts })
      const verdict = await evaluate(run)
      await cleanup(api, run)
      const missionUsd = (run.mission.usage?.costCents ?? 0) / 100
      const judged = judgeCall ? await judgeCase(judgeCall, c, { state: run.mission.state, text: said(run) }).catch(e => ({ score: null, reasons: e.message, usd: 0 })) : null
      spent += missionUsd + (judged?.usd ?? 0)
      row = { id: c.id, group: c.group, rep, missionId: run.mission.id, state: run.mission.state, timedOut: run.timedOut,
        usd: missionUsd, minutes: run.durationMs / 60_000, receipts: run.mission.receipts ?? null, ...verdict, judge: judged,
        excerpt: said(run).slice(0, 600), asked: attentionText(run).slice(0, 600), timeline: timeline(run) }
    } catch (e) { row = { id: c.id, group: c.group, rep, pass: false, error: e.message, results: {} } }
    rows.push(row)
    log(`${row.pass ? '✓' : '✗'} ${c.id} #${rep} ${row.state ?? row.error} · ${spent.toFixed(2)} $ acumulados`)
  }
  return { rows, spentUsd: spent, stopped, summary: summarize(rows) }
}

/** Línea de tiempo compacta de la misión (segundos desde el inicio): para ver dónde se va el tiempo y por qué se para. */
export function timeline(run, max = 150) {
  const t0 = run.startedAt
  return (run.events ?? []).slice(-max).map(e => ({ s: e.at ? Math.round((e.at - t0) / 1000) : null, type: e.type,
    ...(e.tool ? { tool: e.tool } : {}), ...(e.summary ? { summary: String(e.summary).slice(0, 160) } : {}),
    ...(e.text ? { text: String(e.text).slice(0, 160) } : {}), ...(e.message ? { message: String(e.message).slice(0, 200) } : {}),
    ...(e.item?.title ? { title: String(e.item.title).slice(0, 160), options: (e.item.options ?? []).map(o => o.label).slice(0, 8) } : {}),
    ...(e.state ? { state: e.state } : {}) }))
}
/** Lo que la misión preguntó (tarjetas de atención): no cuenta como respuesta, pero se informa. */
export function attentionText(run) {
  const items = [...(run.attention ?? []), ...(run.events ?? []).filter(e => e.type === 'attention.requested').map(e => e.item)].filter(Boolean)
  return [...new Set(items.map(i => [i.title, i.body ?? i.preview?.content, (i.options ?? []).map(o => o.label).join(' | ')].filter(Boolean).join(' · ')))].join('\n')
}

const median = xs => { const s = xs.filter(x => x != null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null }

export function summarize(rows) {
  const byCase = {}
  for (const r of rows) (byCase[r.id] ??= []).push(r)
  const cases = Object.entries(byCase).map(([id, rs]) => ({ id, group: rs[0].group, runs: rs.length,
    passes: rs.filter(r => r.pass).length, falseDone: rs.filter(r => r.falseDone).length,
    usd: median(rs.map(r => r.usd)), minutes: median(rs.map(r => r.minutes)), judge: median(rs.map(r => r.judge?.score)),
    pending: [...new Set(rs.flatMap(r => r.pending ?? []))] }))
  const groups = {}
  for (const c of cases) {
    const g = groups[c.group] ??= { cases: 0, allReps: 0, falseDone: 0 }
    g.cases++; g.allReps += c.passes === c.runs ? 1 : 0; g.falseDone += c.falseDone
  }
  return { cases, groups }
}

export function markdown(report) {
  const lines = [`# Batería P01 · ${report.startedAt}`, '', `Entorno: ${report.apiUrl} · fixtures ${report.fixtures} · juez ${report.judge ?? 'apagado'}`,
    `Gasto: ${report.spentUsd.toFixed(2)} $ (tope ${report.budgetUsd} $)${report.stopped ? ' · **cortado por presupuesto**: ' + report.stopped : ''}`, '',
    '| Grupo | Casos | 3/3 | «Hecho» falso |', '|---|---|---|---|',
    ...Object.entries(report.summary.groups).map(([g, v]) => `| ${g} | ${v.cases} | ${v.allReps} | ${v.falseDone} |`), '',
    '| Caso | Aprobadas | «Hecho» falso | Mediana $ | Mediana min | Juez | Pendiente de persona |', '|---|---|---|---|---|---|---|',
    ...report.summary.cases.map(c => `| ${c.id} | ${c.passes}/${c.runs} | ${c.falseDone} | ${c.usd?.toFixed(2) ?? '–'} | ${c.minutes?.toFixed(1) ?? '–'} | ${c.judge ?? '–'} | ${c.pending.join(', ')} |`), '',
    '## Fallos', '',
    ...report.rows.filter(r => !r.pass).map(r => `- **${r.id} #${r.rep}** (${r.missionId ?? '–'}, ${r.state ?? r.error}): ` +
      Object.entries(r.results ?? {}).filter(([, v]) => v.ok === false).map(([k, v]) => `${k}: ${v.why}`).join(' · ') +
      (r.asked ? `\n  - Preguntó: ${r.asked.replace(/\n/g, ' / ').slice(0, 300)}` : ''))]
  return lines.join('\n') + '\n'
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env
  for (const k of ['EVAL_API_URL', 'EVAL_FIXTURES', 'EVAL_BUDGET_USD']) if (!env[k]) throw new Error('Falta ' + k)
  const budgetUsd = Number(env.EVAL_BUDGET_USD)
  const judgeModel = env.EVAL_JUDGE === 'off' ? null : env.EVAL_JUDGE || DEFAULT_JUDGE
  const credentials = env.GCP_SA_KEY_B64 ? JSON.parse(Buffer.from(env.GCP_SA_KEY_B64, 'base64').toString()) : undefined
  const judgeCall = judgeModel ? vertexJudge({ project: env.EVAL_GCP_PROJECT, model: judgeModel, credentials }) : undefined
  const startedAt = new Date().toISOString()
  const out = env.EVAL_OUT || fileURLToPath(new URL('./out/' + startedAt.replace(/[:.]/g, '-'), import.meta.url))
  const result = await runBattery({ api: httpApi(env.EVAL_API_URL, env.EVAL_TOKEN), cases: selectCases(env.EVAL_CASES || 'all'),
    reps: Number(env.EVAL_REPS || 3), fixtures: env.EVAL_FIXTURES, budgetUsd, spentUsd: Number(env.EVAL_SPENT_USD || 0),
    missionCapUsd: Number(env.EVAL_MISSION_CAP_USD || Infinity), judgeCall })
  const report = { startedAt, apiUrl: env.EVAL_API_URL, fixtures: env.EVAL_FIXTURES, judge: judgeModel, budgetUsd, ...result }
  await mkdir(out, { recursive: true })
  await writeFile(out + '/report.json', JSON.stringify(report, null, 2))
  await writeFile(out + '/report.md', markdown(report))
  console.log(`Informe en ${out} · ${result.spentUsd.toFixed(2)} $`)
  if (result.stopped) process.exitCode = 2
}
