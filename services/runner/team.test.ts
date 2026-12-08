// P25 · Hilos: una sesión por hilo con su modelo, traspaso escrito, manifiesto de reanudación y prompt estable por modelo.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { DEV19_AVAILABLE, planTeam, sessionFor, teamManifest, type Effort, type Team, type TeamManifest } from '../../packages/contracts/src/router.ts'
import { emptyUsage } from './budget.ts'
import { teamFor } from './main.ts'
import { runMission } from './runner.ts'
import type { AgentSession } from './session.ts'
import { MemoryRunnerStore, type MissionRecord } from './store.ts'
import { phasePrompt, TeamRun } from './team.ts'
import { LocalRunnerWorkspace } from './workspace.ts'

const M2 = 'Desarrolla una webapp que permita almacenar gastos personales, clasificarlos y enviar alertas por email. Diseña también la UX inspirada en la UI/UX de Apple'
const M3 = 'Busca hoteles del 12 al 16 en el centro de Oviedo para 3 personas por menos de 100 € por noche y persona'

/** Sesión falsa: apunta modelo, esfuerzo y sesión de cada turno, como haría el Agent SDK. */
function fakeSession(reply: (prompt: string, n: number) => string) {
  let model = 'claude-opus-5-5', effort: Effort = 'medium', id: string | undefined, created = 0
  const turns: { model: string; effort: Effort; resumed?: string; session: string; prompt: string }[] = []
  const session: AgentSession & { turns: typeof turns } = {
    turns,
    async restore(checkpoint) { id = checkpoint.id },
    async checkpoint() { return id ? { id, object: 'obj-' + id } : undefined },
    useThread(thread) { model = thread.model; effort = thread.effort; id = thread.sessionId },
    get sessionId() { return id },
    async turn(prompt) {
      const resumed = id
      id ??= 'sesion-' + ++created
      turns.push({ model, effort, ...(resumed ? { resumed } : {}), session: id, prompt })
      return { model, usage: { input_tokens: 1000, output_tokens: 200 }, text: reply(prompt, turns.length) }
    },
  }
  return session
}

async function run(t: TestContext, team: TeamManifest | undefined, session: AgentSession, record: Partial<MissionRecord> = {}) {
  const work = await mkdtemp(join(tmpdir(), 'nexo-p25-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const store = new MemoryRunnerStore('m1', { goal: M3, state: 'queued', usage: emptyUsage(500), ...record })
  const workspace = new LocalRunnerWorkspace({ root: work, uploader: async () => ({ uri: 'gs://fixture/r', artifactId: 'r1' }) })
  await runMission({ store, workspace, session, missionId: 'm1', signal: new AbortController().signal, team, search: async () => { throw new Error('sin red') } })
  return store
}

const twoModels: Team = { ...planTeam(M3), threads: [
  { id: 'plan', kind: 'plan', title: 'Entender y planificar', choice: { model: 'claude-opus-5-5', effort: 'medium', why: 'plan' }, est: { input: 1, output: 1 }, estCents: 1 },
  { id: 'research', kind: 'research', title: 'Buscar y leer fuentes', choice: { model: 'claude-sonnet-5-5', effort: 'high', why: 'research' }, est: { input: 1, output: 1 }, estCents: 1 },
  { id: 'extract', kind: 'extract', title: 'Extraer datos', choice: { model: 'gemini-4-hydrogen', effort: 'medium', why: 'extract' }, est: { input: 1, output: 1 }, estCents: 1 },
  { id: 'write', kind: 'write', title: 'Redactar la respuesta', choice: { model: 'claude-opus-5-5', effort: 'low', why: 'write' }, est: { input: 1, output: 1 }, estCents: 1 },
  { id: 'verify', kind: 'verify', title: 'Comprobar', choice: { model: 'claude-opus-5-5', effort: 'high', why: 'v' }, est: { input: 1, output: 1 }, estCents: 1 },
] }

test('P25: fases desde planTeam; la verificación no es fase y una llamada de otra familia se une a la fase anterior', () => {
  const manifest = teamManifest(twoModels)
  assert.deepEqual(manifest.phases.map(p => [p.id, p.model, p.effort, p.kinds.join('+')]), [
    ['plan', 'claude-opus-5-5', 'medium', 'plan'],
    ['research', 'claude-sonnet-5-5', 'high', 'research+extract'],
    ['write', 'claude-opus-5-5', 'low', 'write'],
  ])
  assert.equal(manifest.phases[0].state, 'running')
  // Mismo modelo ⇒ se reanuda su sesión; otro modelo ⇒ sesión nueva.
  manifest.phases[0].sessionId = 's-opus'; manifest.phases[1].sessionId = 's-sonnet'
  assert.equal(sessionFor(manifest, 2), 's-opus')
  assert.equal(sessionFor({ ...manifest, phases: manifest.phases.map((p, i) => i === 0 ? { ...p, sessionId: undefined } : p) }, 2), undefined)
  // En dev19 (Opus y Haiku), con los modelos que responden.
  const m2 = teamFor(M2, [...DEV19_AVAILABLE])!
  assert.ok(m2.phases.every(p => p.model === 'claude-opus-5-5'), 'sin Fable ni Sonnet todo va con Opus')
  assert.deepEqual(m2.phases.map(p => p.id), ['plan', 'design', 'code'])
  assert.equal(teamFor('¿Qué hora es en Tokio?', [...DEV19_AVAILABLE])!.phases.length, 1, 'encargo directo: un solo hilo')
  assert.equal(teamFor('x', ['gemini-4-carbon']), undefined, 'sin Claude no hay equipo')
})

test('P25: una sesión por hilo con su modelo y esfuerzo, traspaso escrito y reanudar la sesión del mismo modelo', async t => {
  const session = fakeSession((prompt, n) => n < 3 ? 'Trabajo de la fase ' + n + '.\nTraspaso: dato clave ' + n + ' (https://fuente.example/' + n + ')' : 'Hotel Centro, 95 € por noche y persona.')
  const store = await run(t, teamManifest(twoModels), session)
  const turns = session.turns
  assert.deepEqual(turns.map(x => [x.model, x.effort]), [['claude-opus-5-5', 'medium'], ['claude-sonnet-5-5', 'high'], ['claude-opus-5-5', 'low']])
  assert.equal(turns[0].resumed, undefined)
  assert.equal(turns[1].resumed, undefined, 'cambio de modelo: sesión nueva, nunca la de Opus')
  assert.equal(turns[2].resumed, turns[0].session, 'vuelve a Opus: reanuda la sesión de Opus (caché caliente)')
  assert.match(turns[0].prompt, /→ 1\. Entender y planificar/)
  assert.match(turns[0].prompt, /Ahora te toca solo la fase «Entender y planificar»/)
  assert.match(turns[1].prompt, /Traspaso de la fase «Entender y planificar» \(Opus 5\.5\)[^]*dato clave 1/)
  assert.match(turns[2].prompt, /última fase[^]*entrega el resultado completo/)
  assert.ok(!turns[1].prompt.includes('Trabajo de la fase 1'), 'solo pasa el traspaso, no la charla de la fase')
  // Solo la última fase habla al usuario y la misión termina.
  const said = store.events.filter(e => e.type === 'message.completed').map(e => e.type === 'message.completed' ? e.text : '')
  assert.deepEqual(said, ['Hotel Centro, 95 € por noche y persona.'])
  assert.equal((await store.mission()).state, 'completed')
  assert.deepEqual(store.events.filter(e => e.type === 'mission.milestone').map(e => e.type === 'mission.milestone' ? e.milestone.text : ''),
    ['Hecho: Entender y planificar', 'Hecho: Buscar y leer fuentes · Extraer datos'])
  // Manifiesto final: cada fase con su sesión, modelo, estado y coste.
  const final = store.events.filter(e => e.type === 'team.updated').at(-1)
  assert.ok(final?.type === 'team.updated')
  assert.deepEqual(final.team.phases.map(p => [p.state, p.sessionId, p.model]), [
    ['done', turns[0].session, 'claude-opus-5-5'], ['done', turns[1].session, 'claude-sonnet-5-5'], ['done', turns[0].session, 'claude-opus-5-5']])
  assert.ok(final.team.phases.every(p => p.costCents > 0), 'coste por hilo (P27)')
  assert.match(final.team.phases[0].handoff ?? '', /^Traspaso: dato clave 1/)
})

test('P25: reanudación a mitad: sigue en la fase en curso, con su sesión restaurada y su modelo', async t => {
  const manifest = teamManifest(twoModels)
  manifest.phases[0] = { ...manifest.phases[0], state: 'done', sessionId: 'sesion-opus', handoff: 'Traspaso: plan hecho', costCents: 3 }
  manifest.current = 1; manifest.phases[1].state = 'running'
  const session = fakeSession((_p, n) => n === 1 ? 'Traspaso: precios leídos' : 'Respuesta final.')
  await run(t, manifest, session, { checkpoint: { id: 'sesion-sonnet', object: 'o' }, team: manifest })
  assert.deepEqual(session.turns.map(x => [x.model, x.resumed]), [['claude-sonnet-5-5', 'sesion-sonnet'], ['claude-opus-5-5', 'sesion-opus']])
  assert.match(session.turns[0].prompt, /Traspaso de la fase «Entender y planificar»[^]*plan hecho/)
  // Si el checkpoint es de otra fase (se cortó justo al cambiar), la fase empieza su sesión de cero.
  const other = fakeSession(() => 'Traspaso: x')
  const run2 = new TeamRun(manifest, other, async () => {})
  await run2.start('sesion-opus')
  assert.equal(other.sessionId, undefined)
})

test('P25: una escalada o la reserva cambian el modelo de la fase en un hilo nuevo y lo anotan', async () => {
  const session = fakeSession(() => '')
  const emitted: TeamManifest[] = []
  const crew = new TeamRun(teamManifest(twoModels), session, async m => { emitted.push(structuredClone(m)) })
  await crew.start()
  await session.turn('x', {} as never, 1, new AbortController())
  await crew.changed({ from: 'claude-opus-5-5', to: 'claude-fable-5-2' }, 'escalate')
  assert.equal(session.sessionId, undefined, 'sin reanudar con otro modelo')
  const phase = emitted.at(-1)!.phases[0]
  assert.deepEqual([phase.model, phase.attempt, phase.sessionId], ['claude-fable-5-2', 1, undefined])
  assert.match(phase.why, /escalada: Opus 5\.5 → Fable 5\.2/)
})

test('P25: prompt de sistema y herramientas estables: lo propio de cada fase va en el mensaje del turno', () => {
  const manifest = teamManifest(twoModels)
  const prompts = manifest.phases.map((_, i) => phasePrompt(manifest, i, M3, manifest.phases[i - 1]))
  assert.ok(prompts.every(p => p.includes('Objetivo (no lo cambies): ' + M3)))
  assert.ok(prompts.slice(0, -1).every(p => p.includes('«Traspaso:»')))
})

test('P25: sin equipo (bandera apagada o sombra) el Runner no cambia nada', async t => {
  const session = fakeSession(() => 'Respuesta.')
  const store = await run(t, undefined, session)
  assert.equal(session.turns.length, 1)
  assert.ok(!session.turns[0].prompt.includes('Trabajas en equipo'))
  assert.ok(!store.events.some(e => e.type === 'team.updated'))
})
