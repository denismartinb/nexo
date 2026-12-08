// Reglas propias de L0 (PLAN-DE-PRUEBAS.md §L0). Fallan el CI.
// La deuda que ya existía al crear la regla está en DEUDA, con el PR del plan que la quita.
// Una entrada de DEUDA que ya no hace falta también falla: así la deuda solo baja.
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const SKIP = new Set(['node_modules', 'dist', 'build', '.git', 'test-results', 'playwright-report', 'storybook-static', 'spike', 'templates'])
function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue
    const p = join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(ts|tsx|mjs|js)$/.test(e.name) && !/\.(test|spec|stories)\.(ts|tsx|mjs|js)$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(p)
  }
  return out
}
const rel = p => relative(root, p)
const read = p => readFileSync(p, 'utf8')
const code = p => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const DEUDA = {
  'modelo-en-web': {
    'apps/web/src/brisa/Settings.tsx': 'P27 (Ajustes › Calidad sustituye «Modelo y proveedor»)',
    'apps/web/src/brisa/use-theme-settings.ts': 'P27',
  },
  'intencion-por-regex': {
    // P05 (8-dic): con `engine.runner` encendida ya no deciden nada (no se llaman). Siguen para el camino apagado, que es la
    // vuelta atrás mientras la bandera exista; se borran al retirarla tras la aceptación (P32).
    'services/api/browser-intent.ts': 'tras P32 (P05 la deja sin uso con engine.runner)',
    'services/api/mission-intent.ts': 'tras P32 (P05 la deja sin uso con engine.runner)',
    'services/api/connectors/mission-tools.ts': 'tras P32 (Legacy en solo lectura con engine.runner)',
  },
  // Puertas de llamada a modelos que existen hoy. P06 las reúne en el broker con lista permitida.
  'llamada-a-modelo-fuera-del-broker': {
    'services/runner/artifacts/model.ts': 'P07 (el limitador por modelo exige que todas las llamadas pasen por el broker)',
    // P05: con `engine.runner` no se crean misiones Legacy ni de suscripción personal; el código es la vuelta atrás hasta P32.
    'services/claude-worker/server.mjs': 'tras P32 (P05 deja de usar la suscripción personal con engine.runner)',
    'services/api/image-generator.ts': 'P07', 'services/api/review.ts': 'tras P32 (Legacy)',
    'services/api/web-search.ts': 'tras P32 (Legacy)', 'services/api/model.ts': 'tras P32 (Legacy)', 'services/api/services.ts': 'tras P32 (Legacy en solo lectura)',
    'services/api/video-generator.ts': 'P07', 'services/api/model-catalog.ts': 'P07 (la sonda de P04 vive aquí hasta que el limitador reúna las puertas)',
    'services/browser-worker/full-opus-smoke.mjs': 'P07', 'evals/vertex.mjs': 'P01',
  },
}

// Exentos para siempre (no es deuda): herramientas fuera del producto con motivo. Modelo explícito y coste en su informe.
const EXENTOS = {
  'llamada-a-modelo-fuera-del-broker': {
    'evals/v22/judge.mjs': 'juez de la batería: debe ser independiente del broker que evalúa (otra familia, coste con MODELS)',
    // P06: la puerta misma. Lista permitida (model-choice.ts), esfuerzo explícito y registro model.call con coste.
    'services/runner/vertex.ts': 'pasarela del broker hacia Claude en Vertex',
    'services/runner/gemini.ts': 'adaptador de llamada única a Gemini del broker',
    'services/runner/session.ts': 'el SDK del agente llama solo al relay del broker (ANTHROPIC_BASE_URL)',
    'services/runner/tools/subagent.ts': 'subagente del SDK: hereda modelo y pasa por el broker',
    // P13: la puerta de la API para llamadas sueltas (título, embeddings), con la misma lista permitida y registro.
    'services/api/model-gate.ts': 'puerta de la API: modelo y esfuerzo explícitos, lista permitida de P04 y model.call con coste',
  },
}

const rules = [
  {
    id: 'modelo-en-web',
    why: 'Ningún nombre de modelo en la interfaz fuera de la sección Equipo (ficha 17)',
    files: walk(join(root, 'apps/web/src')).filter(f => !/\/(equipo|team)\//i.test(f) && !/Team\w*\.tsx$/.test(f)),
    test: src => /\bclaude-(?:opus|sonnet|haiku|fable)\b|\b(?:opus|sonnet|haiku|fable|gemini)\b|["'>]\s*Modelo:/i.test(src),
  },
  {
    id: 'intencion-por-regex',
    why: 'Ninguna función wants*/…Intent decide el destino fuera del enrutador; las regex solo dan pistas',
    files: ['services', 'apps/web/src', 'packages'].flatMap(d => walk(join(root, d))).filter(f => !/\/router(\/|\.ts$)/.test(f)),
    test: src => /^(?:export\s+)?(?:async\s+)?(?:function|const|let)\s+(?:wants[A-Z]\w*|\w+Intent)\b/m.test(src) && /\/[^/\n]+\/[gimsuy]*\.(?:test|exec)\(|\.match\(\/|new RegExp/.test(src),
  },
  {
    id: 'llamada-a-modelo-fuera-del-broker',
    why: 'Cada llamada a un modelo pasa por una puerta conocida (broker) con modelo, esfuerzo y registro',
    files: ['services', 'packages', 'apps/web/src', 'evals'].flatMap(d => walk(join(root, d))),
    test: src => /aiplatform\.googleapis|generateContent|rawPredict|streamRawPredict|messages\.create\(|['"]@anthropic-ai\/(?:claude-agent-sdk|sdk|vertex-sdk)['"]|['"]@google\/genai['"]|AnthropicVertex/.test(src),
  },
]

const problems = []
for (const r of rules) {
  const debt = DEUDA[r.id] ?? {}
  const hits = new Set(r.files.filter(f => r.test(code(f))).map(rel).filter(f => !EXENTOS[r.id]?.[f]))
  for (const f of hits) if (!debt[f]) problems.push(`${r.id}: ${f}\n    ${r.why}`)
  for (const f of Object.keys(debt)) if (!hits.has(f)) problems.push(`${r.id}: ${f} ya cumple; quítalo de DEUDA en scripts/check-rules.mjs`)
}

// Node 24 fijado en .nvmrc y en el CI.
if (read(join(root, '.nvmrc')).trim() !== '24') problems.push('node: .nvmrc debe ser 24')
if (!/NODE_VERSION:\s*'24'/.test(read(join(root, '.github/workflows/ci.yml')))) problems.push('node: el CI debe fijar NODE_VERSION 24')

if (problems.length) {
  console.error('Reglas propias (L0):\n' + problems.map(p => '  ✗ ' + p).join('\n'))
  process.exitCode = 1
} else {
  const debt = Object.values(DEUDA).reduce((n, d) => n + Object.keys(d).length, 0)
  console.log(`Reglas propias: ${rules.length} reglas en verde (deuda registrada: ${debt} archivos con su PR).`)
}
