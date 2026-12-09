import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { emptyUsage } from './budget.ts'
import { runMission } from './runner.ts'
import type { AgentSession } from './session.ts'
import { MemoryRunnerStore } from './store.ts'
import { LocalRunnerWorkspace } from './workspace.ts'

import { approved, createVerification, evidenceBlocks, nextStep, parseCriteria, parseVerdict, verificationPlan, verify, type Verdict } from './verify.ts'

const yes = (by = 'claude-opus-5-5'): Verdict => ({ ok: true, criteria: [{ criterion: 'Rutina creada', met: 'yes', evidence: 'routine_create ok' }], reason: 'Cumple.', by, layer: 'claude' })
const no = (reason = 'No se ha creado la rutina.'): Verdict => ({ ok: false, criteria: [{ criterion: 'Rutina creada', met: 'no', evidence: '' }], reason, by: 'claude-opus-5-5', layer: 'claude' })

test('P08: aprobar exige ok y todos los criterios cumplidos; lo ilegible nunca aprueba', () => {
  assert.equal(approved(yes()), true)
  assert.equal(approved({ ...yes(), criteria: [{ criterion: 'x', met: 'unknown', evidence: '' }] }), false)
  assert.equal(approved({ ...yes(), ok: false }), false)
  assert.equal(parseVerdict('no es json', 'm', 'claude').ok, false)
  assert.equal(parseVerdict(JSON.stringify({ ok: true, criteria: [], reason: 'bien' }), 'm', 'claude', 'max_tokens').ok, false)
  assert.equal(parseVerdict(JSON.stringify({ ok: true, criteria: [], reason: 'bien' }), 'm', 'claude', 'refusal').ok, false)
  assert.equal(approved(parseVerdict('```json\n{"ok":true,"criteria":[{"criterion":"a","met":"yes"}],"reason":"ok"}\n```', 'm', 'claude', 'end_turn')), true)
  assert.deepEqual(parseCriteria('{"criteria":["Del 12 al 16","3 personas"]}'), ['Del 12 al 16', '3 personas'])
  assert.equal(parseCriteria('{"criteria":[]}'), undefined)
})

test('P08 · U-V1: 1 y 2 rechazos reintentan, el 3.º pide ayuda; nunca hay «Hecho» con un rechazo', () => {
  assert.deepEqual(nextStep([yes()], 0), { kind: 'done' })
  assert.equal(nextStep([no()], 1).kind, 'retry')
  assert.equal(nextStep([no()], 2).kind, 'retry')
  assert.equal(nextStep([no()], 3).kind, 'need_help')
  assert.equal(nextStep([no()], 4).kind, 'need_help')
  assert.equal(nextStep([yes(), no('Gemini: falta el email')], 1).kind, 'retry')
  assert.equal(nextStep([], 0).kind, 'retry')
  assert.match((nextStep([no()], 1) as { feedback: string }).feedback, /Rutina creada: no se cumple/)
})

test('P08: quién verifica en dev19 y cuándo hay segunda opinión', () => {
  const dev19 = ['claude-opus-5-5', 'claude-haiku-5-5', 'gemini-4-carbon']
  const p = verificationPlan('¿Qué hora es en Tokio?', 'claude-opus-5-5', dev19)
  assert.equal(p.verifier.model, 'claude-opus-5-5')           // el único con nivel ≥ Opus
  assert.equal(p.secondOpinion, true)                         // mismo modelo que el ejecutor ⇒ obligatoria
  assert.equal(p.second, 'gemini-4-carbon')
  const full = verificationPlan('¿Qué hora es en Tokio?', 'claude-sonnet-5-5', ['claude-opus-5-5', 'claude-sonnet-5-5', 'gemini-4-carbon'])
  assert.equal(full.verifier.model, 'claude-opus-5-5')        // otro modelo, nivel ≥
  assert.equal(verificationPlan('Desarrolla una webapp de gastos', 'claude-opus-5-5', ['claude-opus-5-5']).second, undefined)
})

test('P26: el campeón de la segunda opinión va delante de Carbon, solo si es de otra familia y está disponible', () => {
  const all = ['claude-opus-5-5', 'gemini-4-carbon', 'gemini-4-neon']
  assert.equal(verificationPlan('¿Qué hora es en Tokio?', 'claude-opus-5-5', all, ['gemini-4-neon']).second, 'gemini-4-neon')
  assert.equal(verificationPlan('¿Qué hora es en Tokio?', 'claude-opus-5-5', all.slice(0, 2), ['gemini-4-neon']).second, 'gemini-4-carbon')
  assert.equal(verificationPlan('¿Qué hora es en Tokio?', 'claude-opus-5-5', all, ['claude-opus-5-5']).second, 'gemini-4-carbon')
  assert.equal(verificationPlan('¿Qué hora es en Tokio?', 'claude-opus-5-5', all).second, 'gemini-4-carbon')
})

test('P08 · I-V1: el verificador ve imágenes y PDF adjuntos y el registro de herramientas', async () => {
  const blocks = evidenceBlocks({ goal: 'Analiza', criteria: ['a'], result: 'r', deliveries: [], toolLog: [{ tool: 'routine_create', ok: true, summary: 'Cada día 8:00' }],
    files: [{ name: 'foto.png', data: 'iVBORw0KGgo=' }, { name: 'extracto.pdf', data: 'JVBERi0xLjQ=' }, { name: 'notas.bin', data: 'AAAA' }] })
  assert.deepEqual(blocks.map(b => b.type), ['text', 'text', 'image', 'text', 'document'])
  assert.match((blocks[0] as { text: string }).text, /routine_create/)
  const seen: string[][] = []
  const out = await verify({ claude: async (_m, _e, _s, content) => { seen.push(content.map(b => b.type)); return { text: JSON.stringify(yes()), stopReason: 'end_turn' } } },
    { goal: 'Analiza', criteria: ['a'], result: 'r', deliveries: [], toolLog: [], files: [{ name: 'foto.png', data: 'iVBORw0KGgo=' }] },
    { ...verificationPlan('Analiza', 'claude-opus-5-5', ['claude-opus-5-5']), secondOpinion: false })
  assert.deepEqual(seen[0], ['text', 'text', 'image'])
  assert.equal(out.secondOpinion, 'not_needed')
})

test('P08: las dos capas deben aprobar; si Gemini falla no se aprueba; sin Gemini decide Claude y consta', async () => {
  const plan = verificationPlan('¿Qué hora es en Tokio?', 'claude-opus-5-5', ['claude-opus-5-5', 'gemini-4-carbon'])
  const claude = async () => ({ text: JSON.stringify(yes()), stopReason: 'end_turn' })
  const e = { goal: 'g', criteria: ['c'], result: 'r', deliveries: [], toolLog: [], files: [] }
  const both = await verify({ claude, gemini: async () => JSON.stringify(yes()) }, e, plan)
  assert.equal(nextStep(both.verdicts, 0).kind, 'done')
  const against = await verify({ claude, gemini: async () => JSON.stringify(no('Falta la fuente')) }, e, plan)
  assert.equal(nextStep(against.verdicts, 1).kind, 'retry')
  const broken = await verify({ claude, gemini: async () => { throw new Error('403') } }, e, plan)
  assert.equal(broken.verdicts.every(approved), false)
  const none = await verify({ claude }, e, plan)
  assert.equal(none.secondOpinion, 'unavailable')
  assert.equal(none.verdicts.every(approved), true)
})

async function rig(t: TestContext, goal = 'Accede todas las mañanas a mi web y dame un email') {
  const work = await mkdtemp(join(tmpdir(), 'nexo-p08-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  t.mock.method(console, 'info', () => {})
  const store = new MemoryRunnerStore('m1', { goal, state: 'queued', usage: emptyUsage(500) })
  const workspace = new LocalRunnerWorkspace({ root: work, uploader: async () => ({ uri: 'gs://f/r', artifactId: 'r1' }) })
  let turns = 0
  const session: AgentSession = { async restore() {}, async checkpoint() { return undefined },
    async turn() {
      turns++
      return { model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 1 }, text: 'Hecho: te enviaré el informe cada mañana.' }
    } }
  const run = (verification: Parameters<typeof runMission>[0]['verification'], review?: Parameters<typeof runMission>[0]['review']) =>
    runMission({ store, workspace, session, review, missionId: 'm1', signal: new AbortController().signal, search: async () => { throw new Error('sin red') }, verification })
  return { store, run, turns: () => turns }
}

test('P08 · U-V1 en el Runner: con el verificador siempre en contra la misión nunca queda completada', async t => {
  const { store, run, turns } = await rig(t)
  const checks: unknown[] = []
  await run({ mode: 'on', check: async e => { checks.push(e); return { verdicts: [no()], secondOpinion: 'used' } } })
  const m = await store.mission()
  assert.equal(m.state, 'waiting_user')
  assert.equal(turns(), 3)
  assert.equal(checks.length, 3)
  assert.ok(!store.events.some(e => e.type === 'mission.completed'))
  const help = await store.attention('verify-3')
  assert.equal(help?.kind, 'blocker')
  assert.match(help!.preview!.type === 'text' ? help!.preview!.content : '', /Rutina creada: no se cumple/)
  // «Me vale lo que hay»: la persona aprueba; no es aceptación automática.
  await store.setAttention({ ...help!, state: 'resolved', resolution: { choice: 'accept', by: 'user' } })
  await run({ mode: 'on', check: async () => ({ verdicts: [no()], secondOpinion: 'used' }) })
  assert.equal((await store.mission()).state, 'completed')
})

test('P08: aprobado al segundo intento con las indicaciones del verificador', async t => {
  const { store, run, turns } = await rig(t)
  let n = 0
  await run({ mode: 'on', check: async () => ({ verdicts: [++n === 1 ? no() : yes()], secondOpinion: 'used' }) })
  assert.equal(turns(), 2)
  assert.equal((await store.mission()).state, 'completed')
})

test('P08: en sombra el resultado no cambia y el veredicto se registra', async t => {
  const { store, run, turns } = await rig(t)
  const logs: string[] = []
  t.mock.method(console, 'info', (line: string) => { logs.push(line) })
  await run({ mode: 'shadow', check: async () => ({ verdicts: [no()], secondOpinion: 'used' }) })
  assert.equal(turns(), 1)
  assert.equal((await store.mission()).state, 'completed')
  const shadow = JSON.parse(logs.find(l => l.includes('verify.shadow'))!)
  assert.deepEqual([shadow.current, shadow.wouldApprove], [true, false])
})

test('P08: createVerification escribe los criterios una vez y escala solo hacia arriba', async () => {
  let criteriaCalls = 0
  let model = 'claude-opus-5-5'
  const v = createVerification({ mode: 'on', available: ['claude-opus-5-5', 'claude-haiku-5-5'], executor: () => model, files: [], goal: 'Desarrolla una webapp de gastos',
    session: { get model() { return model }, switchModel(m: string) { model = m } },
    claude: async (_m, effort, system) => {
      if (system.startsWith('Escribe los criterios')) { criteriaCalls++; assert.equal(effort, 'low'); return { text: '{"criteria":["App publicada"]}', stopReason: 'end_turn' } }
      return { text: JSON.stringify(yes()), stopReason: 'end_turn' }
    } })
  await v.check({ goal: 'g', result: 'r', deliveries: [], toolLog: [] })
  await v.check({ goal: 'g', result: 'r', deliveries: [], toolLog: [] })
  assert.equal(criteriaCalls, 1)
  assert.equal(await v.escalate(1), undefined) // en dev19 no hay nada por encima de Opus disponible
  const full = createVerification({ mode: 'on', available: ['claude-opus-5-5', 'claude-fable-5-2'], executor: () => model, files: [], goal: 'Desarrolla una webapp de gastos con alertas',
    session: { get model() { return model }, switchModel(m: string) { model = m } }, claude: async () => ({ text: '', stopReason: 'end_turn' }) })
  assert.equal(await full.escalate(1), undefined)              // pickModel(attempt 1) sigue en Opus
  assert.deepEqual(await full.escalate(2), { from: 'claude-opus-5-5', to: 'claude-fable-5-2' })
  assert.equal(model, 'claude-fable-5-2')
})

test('tanda 2: el veredicto tolera la forma y dice por qué no se lee; Gemini cortado no aprueba', async () => {
  const { parseVerdict, toolLogEvidence, TOOL_LOG_RESULT_BUDGET } = await import('./verify.ts')
  const long = JSON.stringify({ ok: true, reason: 'Cumple.', criteria: [{ criterion: 'Fechas', met: 'Yes', evidence: 'x'.repeat(900) }, { criterion: 'Precio', met: 'sí' }] })
  const v = parseVerdict(long, 'gemini-4-carbon', 'second_opinion', 'STOP')
  assert.equal(v.ok, true)
  assert.deepEqual(v.criteria.map(c => c.met), ['yes', 'yes'])
  assert.equal(v.criteria[0].evidence.length, 500)
  assert.match(parseVerdict('{"ok":true,"reason":"bien"', 'g', 'second_opinion', 'MAX_TOKENS').reason, /no terminó \(MAX_TOKENS\)/)
  assert.match(parseVerdict('', 'g', 'second_opinion').reason, /vacío/)
  assert.match(parseVerdict('{"criteria":[]}', 'g', 'second_opinion').reason, /forma: ok, reason|forma: ok/)
  // El registro lleva el resultado de las herramientas más recientes, con un tope total.
  const log = Array.from({ length: 100 }, (_, i) => ({ tool: 'web_fetch', ok: true, summary: 'u' + i, result: String(i).repeat(2_000).slice(0, 2_000) }))
  const evidence = toolLogEvidence(log) as { summary: string; resultado?: string }[]
  assert.equal(evidence.length, 80)
  assert.equal(evidence.at(-1)!.summary, 'u99')
  assert.ok(evidence.at(-1)!.resultado)
  assert.equal(evidence.reduce((n, e) => n + (e.resultado?.length ?? 0), 0), TOOL_LOG_RESULT_BUDGET)
  assert.equal(evidence[0].resultado, undefined)
})

test('P08: cada herramienta deja su resultado para el registro del verificador', async () => {
  const { executeTool, TOOL_RESULT_CHARS } = await import('./tools/index.ts')
  const toolResults = new Map<string, string>()
  const store = { emit: async () => ({}) }
  const fetchPage = async () => ({ trust: 'untrusted', url: 'https://x.example/', markdown: 'Precio: 210,00 € ' + 'x'.repeat(5_000) })
  await executeTool({ store, fetchPage, toolResults } as any, 'web_fetch', 'tool-1', { url: 'https://x.example/' })
  assert.match(toolResults.get('tool-1')!, /210,00 €/)
  assert.equal(toolResults.get('tool-1')!.length, TOOL_RESULT_CHARS)
})

test('P17 · I-R1: en una rutina los criterios se congelan en la primera ejecución y la segunda no llama a nadie para escribirlos', async () => {
  const calls: string[] = []
  const frozen: string[][] = []
  const claude = async (_m: string, _e: string, system: string) => {
    if (system.startsWith('Escribe los criterios')) { calls.push('criterios'); return { text: '{"criteria":["Email con LCP, CLS e INP"]}', stopReason: 'end_turn' } }
    return { text: JSON.stringify(yes()), stopReason: 'end_turn' }
  }
  const first = createVerification({ mode: 'on', available: ['claude-opus-5-5'], executor: () => 'claude-opus-5-5', files: [], goal: 'Mide el rendimiento cada mañana',
    claude, onCriteria: list => frozen.push(list) })
  await first.check({ goal: 'g', result: 'r', deliveries: [], toolLog: [] })
  assert.deepEqual(frozen, [['Email con LCP, CLS e INP']])
  const second = createVerification({ mode: 'on', available: ['claude-opus-5-5'], executor: () => 'claude-haiku-5-5', files: [], goal: 'Mide el rendimiento cada mañana',
    claude, criteria: frozen[0] })
  await second.check({ goal: 'g', result: 'r', deliveries: [], toolLog: [] })
  assert.deepEqual(calls, ['criterios'], 'la segunda ejecución usa los criterios congelados')
  // Criterios ilegibles: se usa el genérico y no se congela.
  const generic: string[][] = []
  const bad = createVerification({ mode: 'on', available: ['claude-opus-5-5'], executor: () => 'claude-opus-5-5', files: [], goal: 'Mide',
    claude: async (_m, _e, system) => system.startsWith('Escribe los criterios') ? { text: 'no', stopReason: 'end_turn' } : { text: JSON.stringify(yes()), stopReason: 'end_turn' },
    onCriteria: list => generic.push(list) })
  await bad.check({ goal: 'g', result: 'r', deliveries: [], toolLog: [] })
  assert.deepEqual(generic, [])
})

test('tanda 1b: un motivo largo del revisor de entrega ya no convierte una aprobación en rechazo', async () => {
  const { reviewMission } = await import('./mission-review.ts')
  const long = 'Cumple: '.padEnd(450, 'x')
  const verdict = await reviewMission('g', 'r', [], [], async () => JSON.stringify({ ok: true, reason: long }))
  assert.equal(verdict.ok, true)
  assert.equal(verdict.reason.length, 450)
  const unreadable = await reviewMission('g', 'r', [], [], async () => 'no es JSON')
  assert.equal(unreadable.ok, false, 'lo ilegible sigue sin aprobar')
})
