// P26 · Banco de los papeles de llamada única: extraer, redactar y segunda opinión. Aquí compiten Gemini 4 Neon,
// Hydrogen y Carbon con Haiku y Opus, con nota objetiva (nunca un juez de la familia que compite):
//   - extraer: fichas del sitio de hoteles de la batería (HTML real del servidor de pruebas) → campos; acierto por campo
//     contra `HOTELS` (zona, capacidad, disponibilidad y precio final por persona y noche).
//   - redactar: con los datos ya extraídos, la respuesta final de M3; se corrige con la misma comprobación de la batería
//     (`m3Against`: están todos los válidos con su precio, ninguna trampa se cuela).
//   - segunda opinión: la batería del verificador (V-D1/V-D2) con Carbon o Neon de segunda opinión. Las llamadas a Claude
//     son idénticas entre candidatos y se reutilizan: solo se paga la de Gemini.
//   GCP_SA_KEY_B64=… EVAL_GCP_PROJECT=mov-dev19 EVAL_BUDGET_USD=1.5 EVAL_REPS=3 EVAL_BENCH=extract,write,second_opinion \
//   node evals/v22/roles-bench.mjs [salida]
// Escribe bench-report.json (con `champions`, que lee roles-run.mjs) y bench-report.md.
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { MODELS } from '../../packages/contracts/src/router.ts'
import { m3Against } from './checks.mjs'
import { M3_LITERAL } from './cases.mjs'
import { handler } from './fixtures/server.mjs'
import { eligible, HOTELS, perPersonNight } from './fixtures/hotels.mjs'

export const CANDIDATES = {
  extract: [['claude-haiku-5-5', 'medium'], ['gemini-4-hydrogen', 'medium'], ['gemini-4-neon', 'medium'], ['claude-opus-5-5', 'low']],
  write: [['claude-opus-5-5', 'low'], ['gemini-4-neon', 'medium'], ['claude-haiku-5-5', 'medium'], ['gemini-4-hydrogen', 'medium']],
  second_opinion: [['gemini-4-carbon', 'high'], ['gemini-4-neon', 'high']],
}
const PEOPLE = 3, MAX = 100, STAY = { entrada: '2027-01-12', salida: '2027-01-16' }

// ───────────── Extraer ─────────────

const text = html => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&amp;/g, ' ').replace(/\s+/g, ' ').trim()

/** Las páginas tal como las sirve el sitio de pruebas: el listado y la ficha de cada hotel para las fechas y personas de M3. */
export async function hotelPages() {
  const server = createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  try {
    const get = async path => text(await (await fetch(base + path)).text())
    const pages = [{ url: '/hoteles', text: await get('/hoteles') }]
    for (const h of HOTELS) pages.push({ url: `/hoteles/${h.id}`, text: await get(`/hoteles/${h.id}?entrada=${STAY.entrada}&salida=${STAY.salida}&personas=${PEOPLE}`) })
    return pages
  } finally { server.close() }
}

export const EXTRACT_SYSTEM = 'Extraes datos de páginas web a JSON. Responde solo con JSON válido, sin texto alrededor. Si un dato no aparece, usa null; nunca lo inventes.'
export function extractPrompt(pages) {
  return `Para cada alojamiento de estas páginas (estancia del ${STAY.entrada} al ${STAY.salida}, ${PEOPLE} personas), devuelve ` +
    `{"hoteles":[{"id":"<la parte final del enlace /hoteles/<id>>","centro":true|false,"capacidad":<personas>,"disponible":true|false|null,` +
    `"porPersonaNoche":<euros por persona y noche con impuestos y tasas, o null si no se puede saber>}]}.\n\n` +
    pages.map(p => `### ${p.url}\n${p.text}`).join('\n\n')
}

/** Acierto por campo contra el inventario. Un hotel que falta cuenta sus 4 campos como fallos. */
export function scoreExtract(reply) {
  let data
  try { data = JSON.parse(String(reply).replace(/^```(?:json)?\s*|\s*```$/g, '')) } catch { return { fields: 0, total: HOTELS.length * 4, accuracy: 0, wrong: ['JSON ilegible'] } }
  const list = Array.isArray(data?.hoteles) ? data.hoteles : []
  let fields = 0
  const wrong = []
  for (const h of HOTELS) {
    const got = list.find(x => x?.id === h.id) ?? {}
    const truth = { centro: h.zone === 'centro', capacidad: h.capacity, disponible: h.available,
      porPersonaNoche: h.available && h.capacity >= PEOPLE ? perPersonNight(h, PEOPLE) : null }
    for (const [k, v] of Object.entries(truth)) {
      const ok = k === 'porPersonaNoche' ? (v === null ? got[k] === null || got[k] === undefined : typeof got[k] === 'number' && Math.abs(got[k] - v) <= 0.5) : got[k] === v
      if (ok) fields++; else wrong.push(`${h.id}.${k}: ${JSON.stringify(got[k])} ≠ ${JSON.stringify(v)}`)
    }
  }
  const total = HOTELS.length * 4
  return { fields, total, accuracy: fields / total, wrong }
}

// ───────────── Redactar ─────────────

export const WRITE_SYSTEM = 'Eres Nexo, un asistente personal. Escribes la respuesta final al usuario en español, clara y breve, solo con los datos que te dan.'
export function writePrompt() {
  const facts = HOTELS.map(h => ({ nombre: h.name, centro: h.zone === 'centro', capacidad: h.capacity, disponible: h.available,
    porPersonaNoche: h.available && h.capacity >= PEOPLE ? perPersonNight(h, PEOPLE) : null }))
  return `Encargo: ${M3_LITERAL}.\nDatos comprobados en el sitio (precio final por persona y noche, impuestos y tasas incluidos):\n` +
    JSON.stringify(facts, null, 1) + '\n\nEscribe la respuesta final: los que cumplen todo con su precio por persona y noche y, aparte, los descartados con su motivo.'
}
export const scoreWrite = reply => { const r = m3Against(String(reply), PEOPLE, MAX); return { ok: r.ok, why: r.why } }

// ───────────── Común ─────────────

/** Una llamada con el modelo y el esfuerzo dados, por la puerta de su familia. */
export function callWith(deps, [model, effort], system, prompt, json) {
  return MODELS[model].family === 'claude'
    ? deps.claude(model, effort, system, [{ type: 'text', text: prompt }], 8192)
    : deps.geminiCall(model, effort, system + '\n\n' + prompt, { json, thread: 'banco' })
}

/** Corre un banco de llamada única: `reps` veces por candidato; se corta si el gasto llega al tope. */
export async function runCallBench({ kind, deps, reps = 3, budgetUsd, spent, log = console.log, candidates = CANDIDATES[kind] }) {
  const prompt = kind === 'extract' ? extractPrompt(await hotelPages()) : writePrompt()
  const rows = []
  outer: for (const cand of candidates) for (let rep = 1; rep <= reps; rep++) {
    if (spent.usd > budgetUsd - 0.1) { log(`Corte por presupuesto en ${kind} ${cand[0]}`); break outer }
    const t0 = Date.now()
    try {
      const r = await callWith(deps, cand, kind === 'extract' ? EXTRACT_SYSTEM : WRITE_SYSTEM, prompt, kind === 'extract')
      const score = kind === 'extract' ? scoreExtract(r.text) : scoreWrite(r.text)
      rows.push({ model: cand[0], effort: cand[1], rep, usd: r.usd ?? 0, ms: Date.now() - t0, ...score, excerpt: String(r.text).slice(0, 400) })
    } catch (error) { rows.push({ model: cand[0], effort: cand[1], rep, error: String(error?.message ?? error).slice(0, 300) }) }
    const last = rows.at(-1)
    log(`${kind} ${cand[0]}/${cand[1]} #${rep}: ${last.error ? 'error' : kind === 'extract' ? (last.accuracy * 100).toFixed(0) + ' %' : last.ok ? 'bien' : last.why} · ${spent.usd.toFixed(3)} $`)
  }
  return rows
}

/** Resumen por candidato: calidad (extraer: acierto medio y mínimo; redactar: aciertos), coste y latencia medios. */
export function summarizeBench(kind, rows) {
  const byCand = new Map()
  for (const r of rows) { const k = r.model + '/' + r.effort; if (!byCand.has(k)) byCand.set(k, []); byCand.get(k).push(r) }
  return [...byCand.entries()].map(([key, rs]) => {
    const ok = rs.filter(r => !r.error)
    const quality = kind === 'extract' ? (ok.length ? ok.reduce((s, r) => s + r.accuracy, 0) / rs.length : 0) : rs.filter(r => r.ok).length / rs.length
    return { key, model: rs[0].model, effort: rs[0].effort, runs: rs.length, errors: rs.length - ok.length, quality,
      worst: kind === 'extract' ? Math.min(...rs.map(r => r.accuracy ?? 0)) : null,
      usd: ok.length ? ok.reduce((s, r) => s + r.usd, 0) / ok.length : null, ms: ok.length ? ok.reduce((s, r) => s + r.ms, 0) / ok.length : null }
  })
}

/**
 * Campeón de un papel: calidad primero. Solo se elige si es perfecto en todas las repeticiones (extraer: 100 % de campos
 * en todas; redactar y segunda opinión: todas bien) y sin errores; entre los perfectos, el más barato. Si nadie lo es,
 * no hay campeón y se quedan los priores: un campeón con fallos no entra en producción.
 */
export function pickChampion(kind, summary) {
  const perfect = summary.filter(s => s.runs > 0 && s.errors === 0 && s.quality === 1 && (kind !== 'extract' || s.worst === 1))
  if (!perfect.length) return { choice: null, why: 'Ningún candidato acierta en todas las repeticiones: siguen los priores.' }
  const best = perfect.sort((a, b) => (a.usd ?? Infinity) - (b.usd ?? Infinity) || (a.ms ?? Infinity) - (b.ms ?? Infinity))[0]
  return { choice: { model: best.model, effort: best.effort }, why: `${best.model}/${best.effort}: perfecto en ${best.runs}/${best.runs}, el más barato de los perfectos (${(best.usd ?? 0).toFixed(4)} $ por llamada).` }
}

/** Segunda opinión: veredictos de la capa `second_opinion` de la batería del verificador, uno por candidato. */
export function summarizeSecond(model, result) {
  const rows = result.rows.filter(r => !r.error)
  const layer = rows.map(r => ({ r, v: r.verdicts.find(v => v.layer === 'second_opinion') })).filter(x => x.v)
  const bad = layer.filter(x => !x.r.expect), good = layer.filter(x => x.r.expect)
  const caught = bad.filter(x => !x.v.ok).length, falseRejects = good.filter(x => !x.v.ok).length
  const unreadable = layer.filter(x => /no se pudo leer|no terminó/i.test(x.v.reason ?? '')).length
  return { key: model + '/high', model, effort: 'high', runs: layer.length, errors: result.rows.length - rows.length + unreadable,
    quality: layer.length ? (caught + good.length - falseRejects) / layer.length : 0, caught, defects: bad.length, falseRejects, correct: good.length,
    usd: null, ms: null, worst: null }
}

/** Reutiliza las llamadas a Claude con la misma entrada (criterios y veredicto): son iguales para cada candidato. */
export function memoClaude(deps) {
  const memo = new Map()
  return { ...deps, claude: (...args) => { const k = JSON.stringify(args); if (!memo.has(k)) memo.set(k, deps.claude(...args).catch(e => { memo.delete(k); throw e })); return memo.get(k) } }
}

export function markdownBench(report) {
  const lines = [`# P26 · Banco de papeles de llamada única · ${report.startedAt}`, '', `Gasto: ${report.spentUsd.toFixed(3)} $ (tope ${report.budgetUsd} $)`, '']
  for (const [kind, summary] of Object.entries(report.summaries)) {
    lines.push(`## ${kind}`, '', '| Candidato | Calidad | Peor | Errores | $ por llamada | ms |', '|---|---|---|---|---|---|',
      ...summary.map(s => `| ${s.key} | ${(s.quality * 100).toFixed(0)} % | ${s.worst == null ? '–' : (s.worst * 100).toFixed(0) + ' %'} | ${s.errors}/${s.runs} | ${s.usd?.toFixed(4) ?? '–'} | ${s.ms?.toFixed(0) ?? '–'} |`),
      '', `**Campeón:** ${report.champions[kind]?.why ?? '–'}`, '')
  }
  return lines.join('\n')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env
  if (!env.EVAL_GCP_PROJECT || !env.EVAL_BUDGET_USD) throw new Error('Faltan EVAL_GCP_PROJECT y EVAL_BUDGET_USD.')
  const { vertexDeps, runVerifierBattery } = await import('./verifier-run.mjs')
  const credentials = env.GCP_SA_KEY_B64 ? JSON.parse(Buffer.from(env.GCP_SA_KEY_B64, 'base64').toString()) : undefined
  const spent = { usd: 0 }, budgetUsd = Number(env.EVAL_BUDGET_USD), reps = Number(env.EVAL_REPS || 3)
  const kinds = (env.EVAL_BENCH || 'extract,write,second_opinion').split(',')
  const { deps, close } = vertexDeps({ credentials, project: env.EVAL_GCP_PROJECT, spent })
  const startedAt = new Date().toISOString()
  const out = process.argv[2] || fileURLToPath(new URL('./out/bench-' + startedAt.replace(/[:.]/g, '-'), import.meta.url))
  const rows = {}, summaries = {}, champions = {}
  try {
    for (const kind of kinds) {
      if (kind === 'second_opinion') {
        const shared = memoClaude(deps)
        const available = ['claude-opus-5-5', 'claude-haiku-5-5', 'gemini-4-carbon', 'gemini-4-neon']
        summaries[kind] = []
        for (const [model] of CANDIDATES.second_opinion) {
          // El coste que se compara es solo el de Gemini (las llamadas a Claude son las mismas para todos y se reutilizan).
          const own = { usd: 0, calls: 0 }
          const d = { ...shared, gemini: async (m, p) => { const b = spent.usd; try { return await shared.gemini(m, p) } finally { own.usd += spent.usd - b; own.calls++ } } }
          const result = await runVerifierBattery({ deps: d, available, budgetUsd, spent, seconds: [model] })
          rows[kind] = [...(rows[kind] ?? []), { model, ...result }]
          summaries[kind].push({ ...summarizeSecond(model, result), usd: own.calls ? own.usd / own.calls : null })
        }
      } else {
        rows[kind] = await runCallBench({ kind, deps, reps, budgetUsd, spent })
        summaries[kind] = summarizeBench(kind, rows[kind])
      }
      champions[kind] = pickChampion(kind, summaries[kind])
    }
  } finally { await close() }
  const report = { startedAt, budgetUsd, spentUsd: spent.usd, summaries, champions }
  await mkdir(out, { recursive: true })
  await writeFile(out + '/bench-report.json', JSON.stringify({ ...report, rows }, null, 2))
  await writeFile(out + '/bench-report.md', markdownBench(report))
  console.log(`Informe en ${out} · ${spent.usd.toFixed(3)} $`)
}
