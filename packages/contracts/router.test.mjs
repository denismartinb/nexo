import { test } from 'node:test'
import { planTeam, matchMission, profileMission, pickModel, verifierFor, fallbackChain, MODELS, MODE, ALL_MODELS, DEV19_AVAILABLE, costOf, NoModelAvailable,                                               } from './dist/router.js'  
import assert from 'node:assert/strict'

// Contrato del enrutador v2.2 (docs/v2.2/funcionalidades/17-enrutador-y-equipo.md)
test('enrutador v2: perfil, política de modelos, equipo y continuidad', () => {
const M1 = 'Accede todas las mañanas a mi web o a un repo, analiza unas métricas determinadas de performance y dame un email'
const M2 = 'desarrolla una webapp que permita almacenar gastos personales, clasificarlos y enviar alertas por email. Diseña también la ux inspirada en la UI/UX de Apple'
const M3 = 'busca hoteles del 12 al 16 en el centro de Oviedo para 3 peronsas por menos de 100€ por noche y persona'
const show = (label        , ctx = {}) => { for (const g of [M1, M2, M3]) { const t = planTeam(g, ctx)
  console.log(`\n[${label}] ${g.slice(0, 48)}…  est ${t.estCents}c` + (t.perRunCents !== undefined ? ` · run ${t.perRunCents}c` : '') + ` · budget ${t.budgetCents}c` + (t.needsBudgetOk ? ' · NEEDS OK' : ''))
  for (const th of t.threads) console.log('  ', th.id.padEnd(8), th.kind.padEnd(14), (MODELS[th.choice.model].label + (th.choice.tool ? ' + ' + MODELS[th.choice.tool].label : '')).padEnd(34), th.choice.effort.padEnd(6), String(th.estCents).padStart(7) + 'c') } }

// ── profile
const p1 = profileMission(M1), p2 = profileMission(M2), p3 = profileMission(M3)
assert.deepEqual([p1.recurring, p1.metrics, p1.emailToSelf, p1.emailToOthers, p1.readsMailbox, p1.complexity], [true, true, true, false, false, 3])
assert.deepEqual([p2.software, p2.design, p2.emailToSelf, p2.emailToOthers, p2.complexity], ['app', true, false, true, 3])
assert.deepEqual([p3.deliverable, p3.complexity, p3.emailToSelf, p3.software], ['list', 2, false, 'none'])
const P = profileMission
assert.equal(P('Envía un email a mi jefe con el resumen').emailToOthers, true); assert.equal(P('Envía un email a mi jefe con el resumen').emailToSelf, false)
assert.equal(P('Envíale un correo a Marta').emailToOthers, true)
assert.equal(P('Resume mis correos de hoy').readsMailbox, true)
assert.equal(P('Programa una reunión con Ana el martes').software, 'none'); assert.equal(P('Programa una reunión con Ana el martes').usesCalendar, true)
assert.equal(P('Organízame la agenda del viaje a Lisboa').readsMailbox, false)
assert.equal(P('Crea un script que renombre archivos').software, 'script'); assert.equal(P('Crea un script que renombre archivos').complexity, 2)
assert.equal(P('Monitoriza el precio del vuelo y avísame si baja').recurring, true)
assert.equal(P('Reserva una mesa para 2 el sábado').action, true)
assert.equal(P('¿Qué hora es en Tokio?').complexity, 1)
assert.equal(P('Resume la versión 5.5 en 2 páginas').constraints, 0)

// ── policy invariants, over every kind × attempt × availability
const kinds = Object.keys(MODE)                
const avails                            = [undefined, DEV19_AVAILABLE, ['claude-opus-5-5', 'gemini-2.5-flash'], ['claude-haiku-5-5', 'claude-opus-5-5']]
for (const prof of [p1, p2, p3]) for (const available of avails) for (const kind of kinds) for (const stakes of ['normal', 'high']         ) {
  let prevTier = -1
  for (const attempt of [0, 1, 2, 3]) {
    let c; try { c = pickModel({ id: 'x', kind, title: '', stakes }, { profile: prof, available, attempt }) } catch (e) { assert.ok(e instanceof NoModelAvailable); assert.equal(kind, 'second_opinion'); continue }
    if (available) assert.ok(available.includes(c.model), `${kind} picked unavailable ${c.model}`)
    if (MODE[kind] === 'loop') assert.ok(MODELS[c.model].agentLoop, `${kind} needs an agent-loop model, got ${c.model}`)
    assert.ok(MODELS[c.model].efforts.includes(c.effort), `${c.model} has no effort ${c.effort}`)
    if (kind !== 'verify') { assert.ok(MODELS[c.model].tier >= prevTier, `${kind} went down on attempt ${attempt}`); prevTier = MODELS[c.model].tier }
    if (['route', 'measure', 'extract', 'write', 'monitor', 'research'].includes(kind)) assert.notEqual(c.model, 'claude-fable-5-2', `${kind} must never reach Fable`)
    const v = verifierFor(c, { profile: prof, available })
    if (MODE[kind] === 'loop') assert.ok(MODELS[v.model].tier >= MODELS[c.model].tier || !ALL_MODELS.some(m => MODELS[m].agentLoop && (!available || available.includes(m)) && MODELS[m].tier >= MODELS[c.model].tier && m !== c.model), `verifier below executor for ${kind}`)
  }
  // budget never touches high stakes, code, plan, design, analyze, browse
  if (kind === 'second_opinion' && !fallbackChain({ id: 'x', kind, title: '' }, { profile: prof, available }).length) continue
  const a = pickModel({ id: 'x', kind, title: '', stakes }, { profile: prof, available }), b = pickModel({ id: 'x', kind, title: '', stakes }, { profile: prof, available, budgetTight: true })
  if (stakes === 'high' || !['research', 'extract', 'write', 'monitor', 'measure'].includes(kind)) assert.equal(a.model, b.model, `${kind} cheapened`)
}
assert.equal(planTeam(M2).threads.find(t => t.kind === 'plan') .choice.model, 'claude-fable-5-2')
assert.equal(planTeam(M2).threads.find(t => t.id === 'verify') .choice.model, 'claude-fable-5-2')
assert.equal(planTeam(M2, { available: DEV19_AVAILABLE }).threads.find(t => t.kind === 'plan') .choice.model, 'claude-opus-5-5')
assert.equal(planTeam(M2).needsBudgetOk, true) // P24: cabe en el tope de app, pero pasa de 3 $ ⇒ OK con la cifra (M2-g)
assert.equal(planTeam(M3).threads.find(t => t.kind === 'research') .choice.tool, 'gemini-4-hydrogen')
assert.equal(planTeam('Reserva una mesa para 2 el sábado').threads.find(t => t.kind === 'browse') .choice.model, 'claude-opus-5-5')
assert.equal(planTeam(M1).threads.find(t => t.kind === 'analyze') .stakes, 'high')
assert.ok(planTeam('Programa una reunión con Ana el martes').estCents < 60)
assert.ok(!planTeam('¿Qué hora es en Tokio?').threads.some(t => ['claude-fable-5-2', 'claude-opus-5-5'].includes(t.choice.model) && t.kind !== 'verify'))
assert.ok(fallbackChain({ id: 'c', kind: 'code', title: '' }, { profile: p2 }).every(m => MODELS[m].agentLoop))
assert.equal(costOf('claude-haiku-5-5', { input: 200_000, output: 0, requests: 1 }), 10); assert.equal(costOf('claude-haiku-5-5', { input: 200_000, output: 0, requests: 4 }), 2)

// ── continuation. Titles: undefined = today's real case (title = goal.slice); string = generated title.
const now = Date.now(), h = 3_600_000
const base = (over                                                   )            => ({ kind: 'mission', recentTurns: [], state: 'done', lastUserTurnAt: now - h, continuable: true, ...over })
const set = (titles         )              => [
  base({ id: 'hot', goal: M3.replace('peronsas', 'personas'), title: titles ? 'Hoteles en Oviedo' : undefined, lastUserTurnAt: now - 2 * h }),
  base({ id: 'gas', goal: M2, title: titles ? 'App de gastos' : undefined, state: 'running', lastUserTurnAt: now - 30 * h, projectId: 'p1' }),
  base({ id: 'perf', kind: 'routine', goal: M1 + ' https://www.miweb.es', title: titles ? 'Informe de rendimiento diario' : undefined, state: 'scheduled', lastUserTurnAt: now - 20 * h }),
]
const cases                              = [
  ['Y si en vez de 3 somos 4 personas y subimos a 120€?', 'continue:hot'],
  ['Y si somos 4?', 'continue:hot'],
  ['Los hoteles de Oviedo, ¿alguno con parking?', 'continue:hot'],
  ['En la app de gastos añade una categoría de mascotas', 'continue:gas', 'continue:gas|ask'],
  ['Nueva categoría de mascotas en la app de gastos', 'continue:gas', 'continue:gas|ask'],
  ['Añade también el CLS al informe de rendimiento de miweb.es', 'routine_edit:perf', 'routine_edit:perf|ask'],
  ['Cambia la hora del informe a las 7', 'routine_edit:perf', 'routine_edit:perf|ask|new'] /* without a generated title or embeddings there is nothing to match: this is why titles are a prerequisite */,
  ['Busca vuelos de Madrid a Oviedo el 12', 'ask'],
  ['Y un restaurante para cenar el sábado?', 'ask|new'],
  ['Busca hoteles en Gijón del 20 al 22 para 2 personas', 'new'],
  ['Ahora escríbeme un poema para mi madre', 'new'],
  ['Añade una tarea a mi lista de la compra', 'new'],
  ['Pero qué tiempo hace mañana en Madrid?', 'new'],
  ['Mejor hazme un resumen del libro Sapiens', 'new'],
  ['Escríbeme un poema para el cumpleaños de mi madre', 'new'],
  ['Nueva misión: hoteles en Gijón para el puente', 'new'],
  ['gracias', 'new'],
]
for (const titles of [true, false]) for (const [inp, wantT, wantNoT] of cases) {
  const want = titles ? wantT : (wantNoT ?? wantT)
  const d = matchMission(inp, set(titles), now)
  const got = 'id' in d ? `${d.kind}:${d.id}` : d.kind
  console.log((titles ? 'T ' : '  ') + got.padEnd(18), want.padEnd(22), inp)
  assert.ok(want.split('|').includes(got), `[titles=${titles}] ${inp} → ${got}, want ${want}`)
}
// routine-run missions are not candidates; a follow-up goes to the last mission the USER touched
assert.equal((matchMission('Y si somos 4?', set(true), now)       ).id, 'hot')
// a cancelled mission cannot take turns: new mission carrying its context
const cancelled = set(true).map(m => m.id === 'hot' ? { ...m, continuable: false, state: 'cancelled'          } : m)
assert.deepEqual((({ kind, contextFrom }     ) => ({ kind, contextFrom }))(matchMission('Los hoteles de Oviedo, ¿alguno con parking?', cancelled, now)), { kind: 'new', contextFrom: 'hot' })
// an open question is answered by a short reply
const asking = [...set(true), base({ id: 'viaje', goal: 'Organiza un viaje a Lisboa en mayo', title: 'Viaje a Lisboa', state: 'waiting_user', pendingQuestion: '¿Prefieres salir desde Madrid o desde Asturias?', lastUserTurnAt: now - 5 * h })]
assert.equal((matchMission('Desde Asturias', asking, now)       ).kind, 'answer_pending')
assert.equal(matchMission('lo que sea', [], now).kind, 'new')
// determinism, and an unrelated extra mission never moves a continue to another mission
const extra = [...set(true), base({ id: 'poema', goal: 'Escribe un poema sobre el mar', title: 'Poema del mar', lastUserTurnAt: now - 0.1 * h })]
for (const [inp] of cases) { if (/^y\s/i.test(inp)) continue /* a bare follow-up legitimately goes to the newest mission */; const a = matchMission(inp, set(true), now), b = matchMission(inp, extra, now)
  assert.deepEqual(a, matchMission(inp, set(true), now)); if (a.kind === 'continue') assert.ok(!('id' in b) || b.id === a.id || b.kind !== 'continue', inp) }
console.log('OK')

})

// P26 · Campeones: evals/roles.json → overrides de pickModel, con esfuerzo; sin medir no cambia nada.
test('campeones: roles.json validado, overrides con esfuerzo y prueba por papel', async () => {
  const { parseRoles, rolesOverrides } = await import('./dist/router.js')
  const { readFileSync } = await import('node:fs')
  const committed = parseRoles(JSON.parse(readFileSync(new URL('../../evals/roles.json', import.meta.url), 'utf8')))
  assert.equal(rolesOverrides(committed), undefined, 'sin medir: los priores de siempre')
  const measured = parseRoles({ version: 1, measuredAt: '2026-12-09', roles: { research: [{ model: 'claude-opus-5-5', effort: 'high' }], extract: [{ model: 'gemini-4-neon' }] } })
  const profile = profileMission('Busca hoteles en Oviedo del 12 al 16 por menos de 100 €')
  const research = pickModel({ id: 'r', kind: 'research', title: '' }, { profile, overrides: rolesOverrides(measured) })
  assert.deepEqual([research.model, research.effort], ['claude-opus-5-5', 'high'])
  assert.equal(pickModel({ id: 'e', kind: 'extract', title: '' }, { profile, overrides: rolesOverrides(measured) }).model, 'gemini-4-neon')
  // Campeón no disponible: se salta y siguen los priores.
  assert.equal(pickModel({ id: 'e', kind: 'extract', title: '' }, { profile, available: ['claude-opus-5-5', 'claude-haiku-5-5'], overrides: rolesOverrides(measured) }).model, 'claude-haiku-5-5')
  // Una prueba (brazo de la comparativa) manda papel a papel sobre los campeones.
  const trial = rolesOverrides(measured, { research: [{ model: 'claude-opus-5-5', effort: 'low' }] })
  assert.equal(pickModel({ id: 'r', kind: 'research', title: '' }, { profile, overrides: trial }).effort, 'low')
  assert.equal(trial.extract[0].model, 'gemini-4-neon')
  for (const bad of [{ version: 2, measuredAt: null, roles: {} }, { version: 1, measuredAt: 'ayer', roles: {} },
    { version: 1, measuredAt: null, roles: { code: [{ model: 'gemini-4-neon' }] } }, { version: 1, measuredAt: null, roles: { verify: [{ model: 'claude-opus-5-5' }] } },
    { version: 1, measuredAt: null, roles: { second_opinion: [{ model: 'claude-opus-5-5' }] } }, { version: 1, measuredAt: null, roles: { plan: [{ model: 'claude-opus-5-5', effort: 'max' }] } },
    { version: 1, measuredAt: null, roles: { magia: [] } }])
    assert.throws(() => parseRoles(bad), /roles\.json no válido/)
})

test('P27: Equipo en pantalla (E-T1, E-T2) y Calidad', async () => {
  const { teamView, teamManifest, missionModelFor, TEAM_QUALITY } = await import('./dist/router.js')
  const M3 = 'Busca hoteles del 12 al 16 en el centro de Oviedo para 3 personas por menos de 100 € por noche y persona'
  const team = teamManifest(planTeam(M3, { available: [...DEV19_AVAILABLE] }))
  team.phases[0].state = 'done'; team.phases[0].costCents = 0.27
  const view = teamView(M3, team, { available: [...DEV19_AVAILABLE], receipts: { 'claude-opus-5-5': { calls: 3, costMicroCents: 27_000_000 }, 'claude-haiku-5-5': { calls: 2, costMicroCents: 400_000 } } })
  // E-T1: una fila por hilo con nombre humano, modelo (etiqueta, no id), estado y coste.
  assert.equal(view.rows.length, team.phases.length)
  assert.deepEqual([view.rows[0].state, view.rows[0].costCents], ['hecho', 0.27])
  for (const r of view.rows) { assert.ok(Object.values(MODELS).some(m => m.label === r.model)); assert.ok(!/claude-|gemini-/.test(r.model)) }
  assert.deepEqual(view.byModel, [{ model: 'Opus 5.5', calls: 3, costCents: 27 }, { model: 'Haiku 5.5', calls: 2, costCents: 0.4 }])
  assert.equal(view.totalCents, 27.4)
  assert.ok(view.rows.some(r => r.search), 'la búsqueda va dentro de su hilo')
  // Sin Sonnet en dev19, la fila lo dice.
  assert.ok(view.rows.some(r => r.notes.some(n => /Sonnet 5\.5 no está disponible aquí: Opus 5\.5/.test(n))))
  // E-T2: la escalada se ve como línea de actividad; la reserva por saturación, también.
  const up = structuredClone(team); up.phases[0].attempt = 1; up.phases[0].model = 'claude-fable-5-2'; up.phases[0].why += ' · escalada: Opus 5.5 → Fable 5.2'
  assert.deepEqual(teamView(M3, up).rows[0].notes, ['Lo reviso con Fable 5.2 para asegurar el resultado'])
  const busy = structuredClone(team); busy.phases[0].why += ' · reserva: Opus 5.5 → Sonnet 5.5'
  assert.deepEqual(teamView(M3, busy).rows[0].notes, ['Opus 5.5 estaba saturado: Sonnet 5.5'])
  // Sin equipo: una fila, la misión con su modelo y lo cobrado a ese modelo.
  const single = teamView('¿Qué hora es en Tokio?', undefined, { missionModel: 'claude-opus-5-5', missionState: 'done', receipts: { 'claude-opus-5-5': { calls: 1, costMicroCents: 1_500_000 } } })
  assert.deepEqual(single.rows.map(r => [r.title, r.model, r.state, r.costCents]), [['Encargo', 'Opus 5.5', 'hecho', 1.5]])
  // Calidad: Máxima pone suelo Opus; Ahorro, techo Sonnet (en dev19, Haiku); el verificador no se abarata.
  assert.deepEqual(Object.keys(TEAM_QUALITY), ['auto', 'maxima', 'ahorro'])
  assert.equal(missionModelFor('maxima', M3, [...DEV19_AVAILABLE]), 'claude-opus-5-5')
  assert.equal(missionModelFor('ahorro', M3, [...DEV19_AVAILABLE]), 'claude-haiku-5-5')
  assert.equal(missionModelFor('ahorro', M3), 'claude-sonnet-5-5')
  assert.equal(missionModelFor('auto', M3, [...DEV19_AVAILABLE]), 'claude-opus-5-5')
  const cheap = planTeam(M3, { available: [...DEV19_AVAILABLE], ...TEAM_QUALITY.ahorro.ctx })
  const verify = cheap.threads.find(t => t.kind === 'verify')
  if (verify) assert.ok(MODELS[verify.choice.model].tier >= 3 || verify.choice.model === 'claude-opus-5-5')
})
