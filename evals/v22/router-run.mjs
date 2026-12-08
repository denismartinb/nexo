// P14 en dev19: (1) U-R4 con el perfil de Haiku 5.5 (salida estructurada, la misma llamada que /v1/route) y
// (2) U-R2 con embeddings reales de Vertex (gemini-embedding-001), que sustituyen a los de bolsa de palabras.
//   npm ci --prefix services/api && npm ci --prefix evals
//   EVAL_GCP_PROJECT=mov-dev19 EVAL_BUDGET_USD=1 node evals/v22/router-run.mjs [salida]
// Autenticación: GCP_SA_KEY_B64 o las credenciales por defecto (gcloud auth application-default login).
// Coste esperado: < 0,10 $ (60 llamadas a Haiku y ≈ 400 embeddings cortos).
import { mkdir, writeFile } from 'node:fs/promises'
import { GoogleAuth } from 'google-auth-library'
import { costOf, embeddingCost } from '../../packages/contracts/src/router.ts'
import { ApiModelGate } from '../../services/api/model-gate.ts'
import { profileWithModel } from '../../services/api/route.ts'
import { PROFILE_CASES, scoreProfiles, heuristicProfiles } from './profile-cases.mjs'
import { calibrationCases, evaluateRouter } from './router-calibration.mjs'

const { GCP_SA_KEY_B64, EVAL_GCP_PROJECT: project, EVAL_BUDGET_USD } = process.env
if (!project || !EVAL_BUDGET_USD) throw new Error('Faltan EVAL_GCP_PROJECT y EVAL_BUDGET_USD.')
const budget = Number(EVAL_BUDGET_USD)
const credentials = GCP_SA_KEY_B64 ? JSON.parse(Buffer.from(GCP_SA_KEY_B64, 'base64').toString()) : undefined
const auth = new GoogleAuth({ credentials, scopes: 'https://www.googleapis.com/auth/cloud-platform' })
const gate = new ApiModelGate(project, { auth, available: async () => ['claude-haiku-5-5'] })
const out = process.argv[2] ?? new URL('./resultados/router', import.meta.url).pathname
await mkdir(out, { recursive: true })
let usd = 0
const charge = { claude: gate.claude.bind(gate) }
gate.claude = async call => {
  if (usd > budget - 0.05) throw new Error('Corte por presupuesto')
  const r = await charge.claude(call)
  usd += costOf(r.model, { input: r.tokens.inputTokens, output: r.tokens.outputTokens }) / 100
  return r
}

// 1 · Perfil con Haiku.
const profiles = []
for (const c of PROFILE_CASES) {
  try { profiles.push(await profileWithModel(gate, c.goal)) }
  catch (error) { profiles.push({ error: String(error?.message ?? error).slice(0, 200) }) }
}
const haiku = scoreProfiles(PROFILE_CASES, profiles)
const hint = scoreProfiles(PROFILE_CASES, heuristicProfiles())

// 2 · Calibración con embeddings reales (cada texto distinto, una vez).
const cache = new Map()
const embed = async (text, task) => {
  const key = task + '\n' + text
  if (!cache.has(key)) { cache.set(key, await gate.embed(text, task, 'calibration')); usd += embeddingCost(text.length) / 100 }
  return cache.get(key)
}
const cases = calibrationCases()
const withReal = []
for (const c of cases) {
  if (usd > budget - 0.05) break
  withReal.push({ ...c, candidates: await Promise.all(c.candidates.map(async m => ({ ...m, embedding: await embed((m.title ? m.title + '. ' : '') + m.goal, 'RETRIEVAL_DOCUMENT') }))),
    queryEmbedding: await embed(c.text, 'RETRIEVAL_QUERY') })
}
const lexical = evaluateRouter(cases)
const semantic = evaluateRouter(withReal, { embeddingsFrom: c => c.queryEmbedding })

const report = { at: new Date().toISOString(), usd: Math.round(usd * 1000) / 1000,
  profile: { haiku: haiku.summary, hint: hint.summary, haikuMisses: haiku.rows.filter(r => !r.ok) },
  router: { lexical: lexical.summary, realEmbeddings: semantic.summary, failures: semantic.rows.filter(r => !r.acceptable) } }
await writeFile(out + '/router-report.json', JSON.stringify({ ...report, profiles }, null, 2))
console.log(JSON.stringify(report, null, 2))
