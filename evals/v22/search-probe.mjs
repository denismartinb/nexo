// P09 · Sonda de la búsqueda real en Vertex (tanda 3 de Devin). Sin agente: llama a `VertexSearch` del Runner con
// consultas fijas y anota modelo, reserva, pensamiento, fuentes, redirecciones sin resolver, coste y latencia.
// Uso: GCP_SA_KEY_B64=… EVAL_GCP_PROJECT=mov-dev19 EVAL_BUDGET_USD=1 node evals/v22/search-probe.mjs <carpeta>
import { mkdir, writeFile } from 'node:fs/promises'
import { GoogleAuth } from 'google-auth-library'
import { VertexSearch } from '../../services/runner/search.ts'

export const PROBE_QUERIES = [
  'hoteles en el centro de Oviedo del 12 al 16 de diciembre para 3 personas, precio por noche',
  'precio hostal centro Oviedo habitación triple diciembre',
  'qué día de la semana es hoy y qué tiempo hace en Oviedo',
  'métricas Core Web Vitals umbrales LCP INP CLS buenos',
  'vuelos Oviedo Madrid 12 de diciembre precio',
]

export function summarizeProbe(rows) {
  const ok = rows.filter(r => !r.error)
  return {
    queries: rows.length, errors: rows.length - ok.length,
    hydrogen: ok.filter(r => r.model === 'gemini-4-hydrogen').length,
    fallbacks: rows.filter(r => r.fallback).length,
    withSources: ok.filter(r => r.sources > 0).length,
    unresolvedRedirects: ok.reduce((n, r) => n + r.redirects, 0),
    paramRejected: rows.filter(r => r.paramRejected).length,
    datedToday: ok.filter(r => r.date).length,
    costUsd: Math.round(ok.reduce((n, r) => n + (r.costCents ?? 0), 0)) / 100,
    p50ms: ok.map(r => r.ms).sort((a, b) => a - b)[Math.floor(ok.length / 2)] ?? null,
  }
}

if (import.meta.main) {
  const { GCP_SA_KEY_B64, EVAL_GCP_PROJECT: project, EVAL_BUDGET_USD } = process.env
  const out = process.argv[2]
  if (!project || !EVAL_BUDGET_USD || !out) throw new Error('Faltan EVAL_GCP_PROJECT, EVAL_BUDGET_USD y la carpeta de salida.')
  const credentials = GCP_SA_KEY_B64 ? JSON.parse(Buffer.from(GCP_SA_KEY_B64, 'base64').toString()) : undefined
  const auth = new GoogleAuth({ credentials, scopes: 'https://www.googleapis.com/auth/cloud-platform' })
  const budgetCents = Number(EVAL_BUDGET_USD) * 100
  const rows = []
  let spent = 0
  for (const query of PROBE_QUERIES) {
    if (spent >= budgetCents * 0.8) { rows.push({ query, error: 'presupuesto' }); continue }
    const logs = []
    const search = new VertexSearch(project, auth, { log: line => logs.push(line) })
    const started = Date.now()
    try {
      const r = await search.search({ query })
      spent += r.costCents ?? 0
      rows.push({ query, model: r.model, ms: Date.now() - started, date: r.date, costCents: r.costCents,
        sources: r.sources.length, redirects: r.sources.filter(s => s.redirect).length,
        sourceUrls: r.sources.map(s => s.url), textStart: r.text.slice(0, 400),
        fallback: logs.some(l => l.event === 'search.fallback'), paramRejected: logs.some(l => l.event === 'gemini.param_rejected'),
        calls: logs.filter(l => l.event === 'model.call') })
    } catch (error) {
      rows.push({ query, ms: Date.now() - started, error: String(error?.message ?? error).slice(0, 300), logs })
    }
    console.log(`${rows.at(-1).error ? '✗' : '✓'} ${query.slice(0, 50)}… ${rows.at(-1).model ?? ''} ${(spent / 100).toFixed(3)} $`)
  }
  await mkdir(out, { recursive: true })
  const summary = summarizeProbe(rows)
  await writeFile(out + '/search-probe.json', JSON.stringify({ summary, rows }, null, 2))
  console.log(JSON.stringify(summary))
}
