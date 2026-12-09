// Mide el verificador de P08 (V-D1/V-D2) con modelos reales. Usa verify.ts del Runner tal cual y sus puertas:
// la pasarela de Vertex (runner/vertex.ts) para Claude y el adaptador (runner/gemini.ts) para la segunda opinión.
//   GCP_SA_KEY_B64=… EVAL_GCP_PROJECT=mov-dev19 EVAL_BUDGET_USD=2 node evals/v22/verifier-run.mjs [salida]
// Requiere `npm ci` en services/runner. Escribe verifier-report.json y verifier-report.md.
import { mkdir, writeFile } from 'node:fs/promises'
import { GoogleAuth } from 'google-auth-library'
import { costOf } from '../../packages/contracts/src/router.ts'
import { startVertex } from '../../services/runner/vertex.ts'
import { callGemini } from '../../services/runner/gemini.ts'
import { approved, verificationPlan, verify, VERIFIER_GEMINI_TOKENS, writeCriteria } from '../../services/runner/verify.ts'
import { VERIFIER_CASES } from './verifier-cases.mjs'

export function summarizeVerifier(all) {
  const rows = all.filter(r => !r.error)
  const errors = all.length - rows.length
  const bad = rows.filter(r => !r.expect), good = rows.filter(r => r.expect)
  const caught = bad.filter(r => !r.approved).length, falseReject = good.filter(r => !r.approved).length
  return { defects: bad.length, caught, detection: bad.length ? caught / bad.length : null,
    correct: good.length, falseRejects: falseReject, falseRejectRate: good.length ? falseReject / good.length : null,
    errors, pass: errors === 0 && bad.length > 0 && caught / bad.length >= 0.9 && good.length > 0 && falseReject / good.length <= 0.1,
    byDefect: Object.fromEntries([...new Set(bad.map(r => r.defect))].map(d => [d, `${bad.filter(r => r.defect === d && !r.approved).length}/${bad.filter(r => r.defect === d).length}`])) }
}

/** Puertas reales de Vertex para las baterías: Claude por la pasarela del Runner y Gemini por su adaptador. Suma el gasto en `spent`. */
export function vertexDeps({ credentials, project, spent = { usd: 0 } }) {
  const auth = new GoogleAuth({ credentials, scopes: 'https://www.googleapis.com/auth/cloud-platform' })
  const proxies = new Map()
  const deps = {
    async claude(model, effort, system, content, maxTokens = 4096) {
      if (!proxies.has(model)) proxies.set(model, startVertex(auth, project, model))
      const proxy = await proxies.get(model)
      const res = await fetch(proxy.url + '/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': proxy.key },
        body: JSON.stringify({ max_tokens: maxTokens, system, messages: [{ role: 'user', content }], output_config: { effort } }) })
      const data = await res.json()
      if (!res.ok) throw new Error('Claude ' + res.status + (data?.error?.message ? ': ' + data.error.message : ''))
      const usd = costOf(model, { input: data.usage?.input_tokens ?? 0, output: data.usage?.output_tokens ?? 0 }) / 100
      spent.usd += usd
      return { text: (data.content ?? []).filter(b => b.type === 'text').map(b => b.text).join(''), stopReason: data.stop_reason, usd }
    },
    async gemini(model, prompt) {
      const r = await callGemini(auth, project, { model, effort: 'high', prompt, json: true, thread: 'verificador', maxOutputTokens: VERIFIER_GEMINI_TOKENS })
      spent.usd += r.costCents / 100
      return { text: r.text, finishReason: r.finishReason }
    },
    /** Llamada única a Gemini con esfuerzo explícito (bancos de P26). */
    async geminiCall(model, effort, prompt, { json = false, thread = 'banco', maxOutputTokens = 8192 } = {}) {
      const r = await callGemini(auth, project, { model, effort, prompt, json, thread, maxOutputTokens })
      spent.usd += r.costCents / 100
      return { text: r.text, finishReason: r.finishReason, usd: r.costCents / 100 }
    },
  }
  return { deps, close: async () => { for (const p of proxies.values()) (await p).close() } }
}

const TRANSIENT = /\b(429|500|502|503|504|529)\b|ECONNRESET|fetch failed|timeout/i

export async function runVerifierBattery({ cases = VERIFIER_CASES, deps, available, budgetUsd, spent = { usd: 0 }, log = console.log, retryDelayMs = 5_000, seconds = [] }) {
  const rows = []
  for (const c of cases) {
    if (spent.usd > budgetUsd - 0.15) { log(`Corte por presupuesto antes de ${c.id}`); break }
    const plan = verificationPlan(c.goal, 'claude-opus-5-5', available, seconds)
    let criteria, out
    try {
      // Tanda 1c: dos casos se perdieron por un 502 suelto del modelo. Un error transitorio se reintenta una vez.
      for (let attempt = 1; ; attempt++) {
        try {
          criteria = await writeCriteria(deps, plan.verifier.model, c.goal)
          out = await verify(deps, { ...c, criteria, files: [] }, plan)
          break
        } catch (error) {
          if (attempt > 1 || !TRANSIENT.test(String(error?.message ?? error))) throw error
          log(`… ${c.id} → error transitorio, reintento: ${String(error?.message ?? error).slice(0, 120)}`)
          await new Promise(resolve => setTimeout(resolve, retryDelayMs))
        }
      }
    } catch (error) {
      // Un fallo de la llamada (p. ej. 400 de Vertex) se apunta con su motivo; dos seguidos paran la batería.
      rows.push({ id: c.id, expect: c.expect, defect: c.defect, error: String(error?.message ?? error).slice(0, 400) })
      log(`! ${c.id} → error: ${rows.at(-1).error}`)
      if (rows.length >= 2 && rows.at(-2).error) { log('Dos errores seguidos: se para la batería.'); break }
      continue
    }
    const ok = out.verdicts.length > 0 && out.verdicts.every(approved)
    rows.push({ id: c.id, expect: c.expect, defect: c.defect, approved: ok, right: ok === c.expect, secondOpinion: out.secondOpinion, criteria,
      verdicts: out.verdicts.map(v => ({ by: v.by, layer: v.layer, ok: approved(v), reason: v.reason })) })
    log(`${ok === c.expect ? '✓' : '✗'} ${c.id} → ${ok ? 'aprueba' : 'rechaza'} · ${spent.usd.toFixed(3)} $`)
  }
  return { rows, summary: summarizeVerifier(rows), spentUsd: spent.usd }
}

if (import.meta.main) {
  const { GCP_SA_KEY_B64, EVAL_GCP_PROJECT: project, EVAL_BUDGET_USD } = process.env
  if (!project || !EVAL_BUDGET_USD) throw new Error('Faltan EVAL_GCP_PROJECT y EVAL_BUDGET_USD.')
  const credentials = GCP_SA_KEY_B64 ? JSON.parse(Buffer.from(GCP_SA_KEY_B64, 'base64').toString()) : undefined
  const spent = { usd: 0 }
  const { deps, close } = vertexDeps({ credentials, project, spent })
  const available = (process.env.EVAL_AVAILABLE ?? 'claude-opus-5-5,claude-haiku-5-5,gemini-4-carbon').split(',')
  const out = process.argv[2] ?? new URL('./out/verificador', import.meta.url).pathname
  try {
    const result = await runVerifierBattery({ deps, available, budgetUsd: Number(EVAL_BUDGET_USD), spent })
    await mkdir(out, { recursive: true })
    await writeFile(out + '/verifier-report.json', JSON.stringify(result, null, 2))
    const s = result.summary
    await writeFile(out + '/verifier-report.md', [`# Verificador P08 · V-D1/V-D2`, '',
      `- Detección de defectos (V-D1, objetivo ≥ 90 %): ${s.caught}/${s.defects}`,
      `- Rechazos de entregas correctas (V-D2, objetivo ≤ 10 %): ${s.falseRejects}/${s.correct}`,
      `- Por defecto: ${Object.entries(s.byDefect).map(([k, v]) => k + ' ' + v).join(' · ')}`,
      `- Resultado: ${s.pass ? 'PASA' : 'NO PASA'} · gasto ${result.spentUsd.toFixed(3)} $`, '', '## Fallos', '',
      ...(s.errors ? [`- Errores de llamada: ${s.errors}`, ...result.rows.filter(r => r.error).map(r => `  - ${r.id}: ${r.error}`)] : []),
      ...result.rows.filter(r => !r.error && !r.right).map(r => `- ${r.id} (${r.expect ? 'correcta' : r.defect}): ${r.approved ? 'aprobó' : 'rechazó'} — ${r.verdicts.map(v => v.by + ': ' + v.reason).join(' | ')}`)].join('\n') + '\n')
    console.log(`Informe en ${out} · ${result.spentUsd.toFixed(3)} $`)
  } finally { close() }
}
