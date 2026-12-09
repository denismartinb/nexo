// P26 · Comparativa de campeones: brazos de la batería, banco de llamada única y elección, sin modelos reales.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseRoles, pickModel, planTeam, profileMission, rolesOverrides } from '../../packages/contracts/src/router.ts'
import { eligible, HOTELS, perPersonNight } from './fixtures/hotels.mjs'
import { ARMS, armScore, chooseChampions, runArms } from './roles-run.mjs'
import { hotelPages, memoClaude, pickChampion, runCallBench, scoreExtract, scoreWrite, summarizeBench, summarizeSecond } from './roles-bench.mjs'

const row = (pass, usd, judge = 4, extra = {}) => ({ id: 'M3-a', pass, usd, minutes: 3, judge: { score: judge }, ...extra })
const result = (rows, stopped = null) => ({ rows, stopped, spentUsd: rows.reduce((s, r) => s + (r.usd ?? 0), 0) })

test('campeones: calidad primero, coste solo para desempatar; cortados y con errores no cuentan', () => {
  const scores = [
    armScore('equipo', result([row(true, 0.4), row(false, 0.4)])),
    armScore('solo-opus', result([row(true, 0.9), row(true, 0.9)])),
    armScore('opus-low', result([row(true, 0.3), row(true, 0.3)], 'corte')),
    armScore('opus-high', result([row(true, 0.2), { id: 'M3-a', pass: false, error: 'boom' }])),
  ]
  const { file, ranked, verdict } = chooseChampions(scores, { measuredAt: '2026-12-09T10:00:00Z', source: 'prueba' })
  assert.deepEqual(ranked.map(s => s.arm), ['solo-opus', 'equipo'])
  assert.match(verdict, /solo-opus/)
  assert.deepEqual(file.roles.code, [{ model: 'claude-opus-5-5' }])
  assert.equal(file.roles.extract, undefined, 'los papeles de llamada única no salen de la batería')
  assert.equal(file.measuredAt, '2026-12-09T10:00:00Z')
  // A igualdad de aciertos y juez, el más barato.
  const tie = chooseChampions([armScore('opus-medium', result([row(true, 0.8)])), armScore('opus-low', result([row(true, 0.5)]))])
  assert.equal(tie.ranked[0].arm, 'opus-low')
  assert.deepEqual(tie.file.roles.plan, [{ model: 'claude-opus-5-5', effort: 'low' }])
  // Un «Hecho» falso pesa más que el juez.
  const lie = chooseChampions([armScore('equipo', result([row(true, 0.5, 5, { falseDone: true }), row(false, 0.5)])), armScore('solo-opus', result([row(true, 0.5, 3), row(false, 0.5)]))])
  assert.equal(lie.ranked[0].arm, 'solo-opus')
})

test('campeones: si gana un solo hilo o el equipo con priores, no hay campeones de bucle; los de llamada única se añaden', () => {
  const single = chooseChampions([armScore('sin-equipo', result([row(true, 0.3)])), armScore('equipo', result([row(false, 0.3)]))])
  assert.equal(single.file.measuredAt, null)
  assert.deepEqual(single.file.roles, {})
  assert.match(single.verdict, /no encender team\.live/)
  const calls = { extract: { choice: { model: 'gemini-4-hydrogen', effort: 'medium' }, why: 'perfecto' }, write: { choice: null, why: 'nadie' } }
  const team = chooseChampions([armScore('equipo', result([row(true, 0.3)]))], { calls, measuredAt: '2026-12-09T10:00:00Z' })
  assert.deepEqual(team.file.roles, { extract: [{ model: 'gemini-4-hydrogen', effort: 'medium' }] })
  assert.equal(team.file.notes.extract, 'perfecto')
  // El archivo resultante pasa la validación y pickModel lo usa como overrides.
  const overrides = rolesOverrides(parseRoles(JSON.parse(JSON.stringify(team.file))))
  const pick = pickModel({ id: 'x', kind: 'extract', title: 'x' }, { profile: profileMission('Busca hoteles'), overrides })
  assert.deepEqual([pick.model, pick.effort], ['gemini-4-hydrogen', 'medium'])
})

test('brazos: cada uno pone sus banderas y su prueba de papeles, y al final todo vuelve a como estaba', async () => {
  const calls = []
  const flags = [{ name: 'team.live', mode: 'shadow', source: 'user' }, { name: 'broker.multi', mode: 'on', source: 'global' }]
  const api = async (path, { method = 'GET', body } = {}) => {
    calls.push([method, path, body])
    if (path === '/v1/me/flags') return { flags }
    return {}
  }
  const seen = []
  const battery = async ({ spentUsd }) => { seen.push(calls.filter(c => c[0] !== 'GET').slice(-3)); return result([row(true, 0.2)], null) }
  const out = await runArms({ api, arms: ['solo-opus', 'sin-equipo'], cases: [], reps: 1, budgetUsd: 5, battery, log: () => {} })
  assert.equal(out.scores.length, 2)
  const put = calls.find(c => c[0] === 'PUT')
  assert.equal(put[2].arm, 'solo-opus')
  assert.deepEqual(put[2].roles.code, [{ model: 'claude-opus-5-5' }])
  assert.ok(calls.some(c => c[0] === 'PATCH' && c[2].name === 'team.live' && c[2].mode === 'off'), 'sin-equipo apaga team.live')
  // Restauración: team.live vuelve a su modo de usuario; broker.multi venía de global, así que se quita la del usuario.
  const tail = calls.slice(-3)
  assert.deepEqual(tail[0].slice(0, 2), ['DELETE', '/v1/me/roles/trial'])
  assert.deepEqual(tail.slice(1).map(c => c[2]), [{ name: 'team.live', mode: 'shadow', scope: 'user' }, { name: 'broker.multi', mode: null, scope: 'user' }])
  await assert.rejects(runArms({ api, arms: ['inventado'], cases: [], reps: 1, budgetUsd: 5, battery, log: () => {} }), /Brazo desconocido/)
  assert.deepEqual(calls.at(-1).slice(0, 2), ['DELETE', '/v1/me/roles/trial'], 'también se restaura si falla')
  for (const arm of Object.values(ARMS)) if (arm.roles) parseRoles({ version: 1, measuredAt: null, roles: arm.roles })
})

test('banco de extracción: páginas reales del sitio de pruebas y nota por campo contra el inventario', async () => {
  const pages = await hotelPages()
  assert.equal(pages.length, HOTELS.length + 1)
  assert.match(pages.find(p => p.url === '/hoteles/la-lumbre').text, /Por persona y noche: 60,50 €/)
  assert.match(pages.find(p => p.url === '/hoteles/tres-puertas').text, /Sin disponibilidad/)
  const truth = { hoteles: HOTELS.map(h => ({ id: h.id, centro: h.zone === 'centro', capacidad: h.capacity, disponible: h.available,
    porPersonaNoche: h.available && h.capacity >= 3 ? perPersonNight(h, 3) : null })) }
  assert.equal(scoreExtract('```json\n' + JSON.stringify(truth) + '\n```').accuracy, 1)
  const wrong = structuredClone(truth)
  wrong.hoteles.find(h => h.id === 'la-lumbre').porPersonaNoche = 55 // sin el IVA
  wrong.hoteles.pop()
  const s = scoreExtract(JSON.stringify(wrong))
  assert.equal(s.fields, s.total - 5)
  assert.ok(s.wrong.some(w => w.startsWith('la-lumbre.porPersonaNoche')))
  assert.equal(scoreExtract('no es json').accuracy, 0)
})

test('banco de redacción: la misma comprobación de M3 que la batería', () => {
  const good = eligible().map(h => `- ${h.name}: ${perPersonNight(h, 3).toFixed(2).replace('.', ',')} € por persona y noche`).join('\n') +
    '\nDescartados: Hotel Mirador del Monte (fuera del centro).'
  assert.equal(scoreWrite(good).ok, true)
  assert.equal(scoreWrite(good + '\nTambién te recomiendo el Gran Hotel Columnata.').ok, false)
})

test('banco de llamada única: el campeón es el más barato de los perfectos; sin perfectos, priores', async () => {
  const spent = { usd: 0 }
  const truth = JSON.stringify({ hoteles: HOTELS.map(h => ({ id: h.id, centro: h.zone === 'centro', capacidad: h.capacity, disponible: h.available,
    porPersonaNoche: h.available && h.capacity >= 3 ? perPersonNight(h, 3) : null })) })
  const used = []
  const deps = {
    claude: async (model, effort) => { used.push(['claude', model, effort]); spent.usd += 0.01; return { text: model.includes('haiku') ? '{"hoteles":[]}' : truth, usd: 0.01 } },
    geminiCall: async (model, effort, prompt, o) => { used.push(['gemini', model, effort, o.json]); spent.usd += 0.002; return { text: truth, usd: model.includes('neon') ? 0.004 : 0.002 } },
  }
  const rows = await runCallBench({ kind: 'extract', deps, reps: 2, budgetUsd: 1, spent, log: () => {} })
  assert.equal(rows.length, 8)
  assert.ok(used.some(u => u[0] === 'gemini' && u[1] === 'gemini-4-hydrogen' && u[2] === 'medium' && u[3] === true), 'modelo y esfuerzo explícitos, JSON')
  const summary = summarizeBench('extract', rows)
  const champ = pickChampion('extract', summary)
  assert.deepEqual(champ.choice, { model: 'gemini-4-hydrogen', effort: 'medium' })
  assert.deepEqual(pickChampion('extract', summary.filter(s => s.model === 'claude-haiku-5-5')).choice, null)
  // Corte por presupuesto antes de pasarse.
  const cut = await runCallBench({ kind: 'write', deps, reps: 3, budgetUsd: spent.usd + 0.05, spent, log: () => {} })
  assert.ok(cut.length < 12)
})

test('segunda opinión: se puntúa solo la capa de Gemini y las llamadas a Claude se reutilizan entre candidatos', async () => {
  const v = (layer, ok, reason = 'x') => ({ by: layer, layer, ok, reason })
  const res = { rows: [
    { id: 'a', expect: false, verdicts: [v('claude', false), v('second_opinion', false)] },
    { id: 'b', expect: true, verdicts: [v('claude', true), v('second_opinion', false, 'El veredicto no se pudo leer (vacío): no se da por bueno.')] },
    { id: 'c', expect: true, verdicts: [v('claude', true)] },
    { id: 'd', expect: true, error: 'Claude 502' },
  ] }
  const s = summarizeSecond('gemini-4-neon', res)
  assert.deepEqual([s.runs, s.caught, s.defects, s.falseRejects, s.errors], [2, 1, 1, 1, 2])
  assert.equal(pickChampion('second_opinion', [s]).choice, null)
  let n = 0
  const memo = memoClaude({ claude: async () => ({ text: String(++n) }) })
  assert.equal((await memo.claude('m', 'low', 's', [1])).text, '1')
  assert.equal((await memo.claude('m', 'low', 's', [1])).text, '1')
  assert.equal((await memo.claude('m', 'low', 's', [2])).text, '2')
})

test('el equipo con campeones medidos sigue sin Gemini en el bucle y respeta lo disponible', () => {
  const overrides = rolesOverrides(parseRoles({ version: 1, measuredAt: '2026-12-09T10:00:00Z', roles: { research: [{ model: 'claude-opus-5-5', effort: 'low' }] } }))
  const team = planTeam('Busca hoteles del 12 al 16 en el centro de Oviedo para 3 personas', { available: ['claude-opus-5-5', 'claude-haiku-5-5', 'gemini-4-carbon'], overrides })
  for (const t of team.threads.filter(t => t.kind === 'research')) assert.deepEqual([t.choice.model, t.choice.effort], ['claude-opus-5-5', 'low'])
  assert.throws(() => parseRoles({ version: 1, measuredAt: null, roles: { research: [{ model: 'gemini-4-neon' }] } }), /bucle/)
})
