import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as v from './dist/v21.js'
import { initialsOf, groupOf, formatMetric, formatDelta, shouldNotify } from './dist/v2.js'

test('perfil y formato español, sin depender de la configuración del proceso', () => {
  assert.equal(initialsOf('  Denis   Martín Barroso '), 'DM')
  assert.equal(initialsOf('Ana'), 'A'); assert.equal(initialsOf(' '), '·')
  assert.equal(groupOf('queued'), 'running'); assert.equal(groupOf('failed'), 'done')
  assert.equal(groupOf('waiting_user'), 'waiting_user'); assert.equal(groupOf('ready_for_review'), 'ready_for_review')
  assert.equal(formatMetric(87412, '€'), '87.412 €'); assert.equal(formatMetric(1.25, '', 2), '1,25')
  assert.equal(formatDelta(-.1), '−0,1 %'); assert.equal(formatDelta(1.8, 24), '+1,8 % en 24 h')
  assert.equal(formatDelta(0), '±0,0 %')
})
test('avisos de rutina: umbrales estrictos y primer dato', () => {
  for (const [rule, value, last, expected] of [
    [{ type: 'always' }, undefined, undefined, true], [{ type: 'never' }, 1, 0, false],
    [{ type: 'threshold', op: 'above', value: 10 }, undefined, 1, false],
    [{ type: 'threshold', op: 'above', value: 10 }, 10, 1, false],
    [{ type: 'threshold', op: 'above', value: 10 }, 11, 1, true],
    [{ type: 'threshold', op: 'below', value: 10 }, 9, 1, true],
    [{ type: 'change', percent: 10 }, 100, undefined, true],
    [{ type: 'change', percent: 10 }, 100, 0, true],
    [{ type: 'change', percent: 10 }, 110, 100, false],
    [{ type: 'change', percent: 10 }, 111, 100, true],
    [{ type: 'change', percent: 10 }, undefined, 100, false],
  ]) assert.equal(shouldNotify(rule, value, last), expected)
})
test('presentación: límites y escalado monótono, sin volver a respuesta', () => {
  assert.equal(v.chooseDisplay({ plannedSteps: 1, estimatedSeconds: 8 }), 'answer')
  assert.equal(v.chooseDisplay({ plannedSteps: 1, estimatedSeconds: 9 }), 'line')
  assert.equal(v.chooseDisplay({ plannedSteps: 4, estimatedSeconds: 60 }), 'line')
  assert.equal(v.chooseDisplay({ plannedSteps: 5, estimatedSeconds: 60 }), 'plan')
  assert.equal(v.chooseDisplay({ plannedSteps: 1, estimatedSeconds: 1, template: 'trip' }), 'ficha')
  const order = ['answer', 'line', 'plan', 'ficha']
  for (let from = 0; from < 4; from++) for (let to = 0; to < 4; to++)
    assert.equal(v.canTransition(order[from], order[to]), to >= from)
})
test('esperar nunca se confunde con trabajar; estados finales prevalecen', () => {
  for (const [input, output] of [['queued', 'todo'], ['running', 'working'], ['waiting_user', 'waiting_user'], ['ready_for_review', 'done'], ['done', 'done'], ['cancelled', 'skipped'], ['failed', 'failed']])
    assert.equal(v.workStateOf(input), output)
  assert.equal(v.workStateOf('running', { kind: 'time' }), 'scheduled')
  assert.equal(v.workStateOf('queued', { kind: 'event' }), 'waiting_external')
  assert.equal(v.workStateOf('done', { kind: 'time' }), 'done')
  assert.equal(v.workStateOf('running', { kind: 'time', resolvedAt: 1 }), 'working')
  assert.equal(v.activityOf({ steps: ['working'], openAttention: 1, openWaits: [] }), 'blocked')
  assert.equal(v.activityOf({ steps: ['working'], openAttention: 1, openWaits: [], paused: true }), 'paused')
  for (const [steps, waits, result] of [[['working'], [], 'working'], [['done', 'skipped'], [], 'done'], [[], [{ kind: 'event' }], 'waiting'], [[], [{ kind: 'time' }], 'scheduled'], [[], [], 'working']])
    assert.equal(v.activityOf({ steps, openWaits: waits, openAttention: 0 }), result)
})
test('secciones: OK primero sin mutar, progreso no cuenta pasos omitidos', () => {
  const sections = [{ id: 'a', state: 'working', order: 0 }, { id: 'b', state: 'waiting_user', order: 2 }, { id: 'c', state: 'done', order: 1 }]
  assert.deepEqual(v.orderSections(sections).map(s => s.id), ['b', 'a', 'c'])
  assert.deepEqual(sections.map(s => s.id), ['a', 'b', 'c'])
  assert.equal(v.missionPhase(['done', 'skipped']), 'listo')
  assert.equal(v.missionPhase(['working', 'waiting_user']), 'espera tu OK')
  assert.equal(v.statusLine({ facts: ['19–23 dic', '2 personas'], sections }), '19–23 dic · 2 personas · espera tu OK')
  assert.deepEqual(v.planProgress({ steps: [{ state: 'done' }, { state: 'working' }, { state: 'skipped' }] }), { done: 1, total: 2 })
  assert.deepEqual(v.stepFromSubagent({ id: 'x', title: 'Buscar vuelo', phrase: 'Comparando', state: 'queued', attentionId: 'ok' }, 3),
    { id: 'x', title: 'Buscar vuelo', sub: 'Comparando', state: 'todo', subagentId: 'x', attentionId: 'ok', order: 3 })
})
test('duraciones y edad no muestran cero ni duración inventada', () => {
  for (const [ms, result] of [[0, '1 s'], [22000, '22 s'], [60000, '1 min'], [64000, '1 min 4 s'], [3600000, '1 h'], [6600000, '1 h 50 min']])
    assert.equal(v.formatDuration(ms), result)
  assert.equal(v.collapsedLine('Revisé 48 correos', 22000), 'Revisé 48 correos · 22 s')
  assert.equal(v.missionAge(0, 25 * 60000), 'hace 25 min')
  assert.equal(v.missionAge(0, 3 * 3600000), 'hace 3 h')
  assert.equal(v.missionAge(0, 25 * 3600000), 'día 2')
})
test('bandeja y borde: orden estable; no animar esperas ni distraer en misión', () => {
  const card = (kind, createdAt) => ({ attention: { kind, createdAt } })
  const cards = [card('blocker', 1), card('approval', 4), card('decision', 2), card('approval', 3)]
  assert.deepEqual(v.sortInbox(cards).map(c => c.attention.createdAt), [3, 4, 2, 1])
  assert.equal(cards[0].attention.kind, 'blocker')
  assert.equal(v.edgeNow({ route: '/m/1', running: [], flash: { kind: 'flash' } }), null)
  assert.equal(v.edgeNow({ route: '/', running: [{ activity: 'scheduled' }] }), null)
  assert.deepEqual(v.edgeNow({ route: '/', running: [{ activity: 'blocked', waiting: true }] }), { kind: 'dot' })
  assert.equal(v.edgeNow({ route: '/', running: [1, 2, 3, 4].map(missionId => ({ missionId, activity: 'working' })) }).rings.length, 3)
  assert.equal(v.edgeNow({ route: '/', running: [], flash: { kind: 'flash', text: 'Nuevo' } }).text, 'Nuevo')
})
test('selección, A1 base cero y exportaciones que necesitan OK', () => {
  assert.equal(v.selectionChip({ kind: 'canvas', nodeIds: ['1'], label: 'Título' }), 'Título')
  assert.deepEqual(v.parseA1('D9'), { col: 3, row: 8 }); assert.deepEqual(v.parseA1('aa1'), { col: 26, row: 0 })
  for (const bad of ['A0', '1A', '', 'A-1', 'A1:B2', 'A9999999999999999999999']) assert.throws(() => v.parseA1(bad))
  assert.equal(v.exportNeedsApproval({ type: 'download' }), false)
  assert.equal(v.exportNeedsApproval({ type: 'link' }), false)
  assert.equal(v.exportNeedsApproval({ type: 'send', to: 'Ana' }), true)
})
test('caducidad: no autorizar por silencio; un recordatorio con margen', () => {
  for (const action of ['send', 'publish', 'pay', 'approve', 'unknown']) assert.equal(v.safeDefault(action), 'let_go')
  for (const action of ['decline', 'skip_step', 'pause_mission']) assert.equal(v.safeDefault(action), action)
  assert.equal(v.defaultRemindAt(0, 30 * 60000), undefined)
  assert.equal(v.defaultRemindAt(0, 60 * 60000), 30 * 60000)
  assert.equal(v.defaultRemindAt(0, 4 * 3600000), 2 * 3600000)
  assert.equal(v.isLongMission({ openWaits: 0, estimatedSeconds: 1800 }), false)
  assert.equal(v.isLongMission({ openWaits: 1 }), true)
  assert.equal(v.buildSince('m', [], 0), null)
  const milestones = [{ id: 'old', at: 1, tone: 'ok' }, { id: 'new', at: 3, tone: 'ok' }, { id: 'bad', at: 4, tone: 'bad' }]
  assert.deepEqual(v.buildSince('m', milestones, 1, 1).items.map(m => m.id), ['bad'])
  assert.equal(milestones[0].id, 'old')
})
test('silencio cruzando medianoche, urgencia explícita y presupuesto', () => {
  const quiet = { start: '22:00', end: '08:00' }
  assert.equal(v.inQuietHours(22 * 60, quiet), true); assert.equal(v.inQuietHours(8 * 60, quiet), false)
  assert.equal(v.inQuietHours(12 * 60, { start: '10:00', end: '14:00' }), true)
  assert.deepEqual(v.deliverAt(23 * 60, quiet), { inMin: 540 })
  assert.deepEqual(v.deliverAt(23 * 60, quiet, { expiresInMin: 20 }), { inMin: 540 })
  assert.equal(v.deliverAt(23 * 60, quiet, { expiresInMin: 20, allowUrgent: true }), 'now')
  assert.equal(v.deliverAt(9 * 60, quiet), 'now')
  assert.equal(v.shouldPush('needs_me', 'attention'), true); assert.equal(v.shouldPush('needs_me', 'done'), true)
  assert.equal(v.shouldPush('needs_me', 'milestone'), false); assert.equal(v.shouldPush('milestones', 'progress'), false)
  assert.equal(v.shouldPush('all', 'progress'), true)
  assert.equal(v.budgetGate(79, 100), 'ok'); assert.equal(v.budgetGate(80, 100), 'warn'); assert.equal(v.budgetGate(100, 100), 'stop')
})
test('navegador: intención visible, datos sensibles humanos, telemetría silenciosa', () => {
  assert.equal(v.classifyBrowserAction({ type: 'navigate' }), 'allow')
  assert.equal(v.classifyBrowserAction({ type: 'click', targetText: 'Aceptar cookies' }), 'allow')
  assert.equal(v.classifyBrowserAction({ type: 'click', targetText: 'Confirmar compra' }), 'intent')
  assert.equal(v.classifyBrowserAction({ type: 'submit', formHasAmount: true }), 'intent')
  for (const autocomplete of ['one-time-code', 'cc-number', 'current-password']) assert.equal(v.classifyBrowserAction({ type: 'type', autocomplete }), 'human')
  assert.equal(v.classifyBrowserAction({ type: 'type', inputType: 'password' }), 'human')
  assert.equal(v.classifyBrowserAction({ type: 'click', hasCaptcha: true }), 'human')
  assert.equal(v.classifyBrowserAction({ type: 'type', inputType: 'text' }), 'allow')
  assert.equal(v.isTelemetryHost('beacon.DYNATRACE.com'), true)
  assert.equal(v.isTelemetryHost('dynatrace.com.evil.test'), false)
  assert.equal(v.displayDomain('https://t3.movistar.es/login?token=secret'), 'movistar.es')
  assert.equal(v.displayDomain('https://www.example.co.uk/a'), 'example.co.uk')
  assert.equal(v.displayDomain('sub.example.com/path'), 'example.com')
})
