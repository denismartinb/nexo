import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from './test-fixture.ts'
import { type Occurrence, type Rule, exposedRule } from './automation-types.ts'
import { Automations, type AutomationStore, type TriggerJob } from './automations.ts'
import type { Mission } from './mission.ts'
import { condition, monitorUrl, observe, publicAddress } from './monitor.ts'

function fixture() {
  const rules = new Map<string, Rule>(), runs = new Map<string, Occurrence>()
  const tasks: TriggerJob[] = [], events: TriggerJob[] = [], missions = new Set<string>(), sent: string[] = []
  let now = 1_800_000_000_000
  let observed = true
  const store: AutomationStore = {
    list: async () => [...rules.values()],
    upcoming: async at => [...rules.values()].filter(rule => rule.nextAt !== null && rule.nextAt <= at),
    history: async () => [...runs.values()],
    async *reminderCandidates(ruleId) { yield* [...runs.values()].filter(run => run.ruleId === ruleId && run.state === 'fired').sort((a, b) => b.at - a.at) },
    pendingEmail: async () => [...runs.values()].filter(run => run.delivery?.state === 'pending'),
    read: async id => rules.get(id),
    async change(id, key, update) {
      const { value, rule, run } = update(rules.get(id), runs.get(key))
      if (rule === null) rules.delete(id)
      else if (rule) rules.set(id, rule)
      if (run) runs.set(key, run)
      return value
    },
  }
  const automations = new Automations(store,
    { create: async key => { missions.add(key); return { id: key } as Mission } },
    { enqueue: async job => { tasks.push(job) }, publish: async job => { events.push(job) } },
    { send: async mail => { sent.push(mail.to); return 'dry-run' } }, async () => observed, () => now,
  )
  return { automations, store, tasks, events, missions, sent, now: () => now,
    advance: () => { now += 60_000 }, matches: (value: boolean) => { observed = value } }
}

const action = { kind: 'mission', goal: 'Resume la información.' } as const

test('borrar una regla invalida tareas encoladas sin eliminar el historial', async () => {
  const { automations, tasks, missions, advance } = fixture()
  const { rule } = await automations.save({ title: 'Horario', trigger: { kind: 'schedule', everyMinutes: 1 }, action })
  advance()
  await automations.sweep()
  assert.equal(tasks.length, 1)
  await automations.process(tasks[0])
  assert.equal((await automations.history()).length, 1)
  advance()
  await automations.sweep()
  assert.equal(tasks.length, 2)
  await automations.remove(rule.id)
  await automations.process(tasks[1])
  assert.equal((await automations.list()).length, 0)
  assert.equal((await automations.history()).length, 1)
  assert.equal(missions.size, 1)
})
const monitor = { kind: 'monitor', url: 'https://example.com/', everyMinutes: 1, format: 'json', path: 'status.ok', expected: 'true' } as const

test('el horario dispara una sola misión por turno y pausar invalida tareas en cola', async () => {
  const f = fixture()
  const { rule } = await f.automations.save({ title: 'Cada minuto', trigger: { kind: 'schedule', everyMinutes: 1 }, action })
  await f.automations.sweep()
  assert.equal(f.tasks.length, 0)
  f.advance()
  await f.automations.sweep()
  await f.automations.process(f.tasks[0])
  await f.automations.process(f.tasks[0])
  assert.equal(f.missions.size, 1)
  assert.equal((await f.store.read(rule.id))?.nextAt, f.now() + 60_000)
  f.advance()
  await f.automations.sweep()
  await f.automations.enable(rule.id, false)
  await f.automations.process(f.tasks[1])
  assert.equal(f.missions.size, 1)
})

test('el monitor dispara solo al pasar a verdadero y vuelve a armarse al pasar a falso', async () => {
  const f = fixture()
  const { rule } = await f.automations.save({ title: 'Estado', trigger: monitor, action })
  for (const value of [true, true, false, true]) {
    f.matches(value); f.advance()
    await f.automations.sweep()
    await f.automations.process(f.tasks.at(-1)!)
  }
  assert.deepEqual((await f.store.history()).map(run => run.state), ['fired', 'ignored', 'ignored', 'fired'])
  assert.equal(f.missions.size, 2)
  assert.deepEqual((await f.store.read(rule.id))?.observations?.map(point => point.value), [true, true, false, true])
  assert.deepEqual(observe(monitor, '{"status":{"ok":0}}'), { matched: false, value: 0 })
  assert.equal(condition(monitor, '{"status":{"ok":true}}'), true)
  assert.equal(condition({ ...monitor, format: 'html' }, '<p>true</p>'), true)
})

test('el webhook verifica cuerpo, ID y timestamp y deduplica entregas', async () => {
  const f = fixture()
  const { rule, newKey } = await f.automations.save({ title: 'Aviso', trigger: { kind: 'webhook' }, action })
  assert.ok(newKey)
  assert.equal('signingKey' in exposedRule(rule), false)
  const body = Buffer.from('{"details":42}')
  const timestamp = String(f.now() / 1000)
  const sig = 'sha256=' + createHmac('sha256', newKey).update(timestamp + '.event1.').update(body).digest('hex')
  await assert.rejects(f.automations.webhook(rule.id, timestamp, 'event2', body, sig))
  await assert.rejects(f.automations.webhook(rule.id, timestamp, 'event1', Buffer.from('{}'), sig))
  for (let i = 0; i < 2; i++) {
    await f.automations.webhook(rule.id, timestamp, 'event1', body, sig)
    await f.automations.process(f.events[i])
  }
  assert.equal(f.missions.size, 1)
  for (let i = 0; i <= 5; i++) f.advance()
  await assert.rejects(f.automations.webhook(rule.id, timestamp, 'event1', body, sig))
})

test('los avisos de terceros requieren decisión explícita y no vuelven a enviarse', async () => {
  const f = fixture()
  await f.automations.save({ title: 'Aviso', trigger: { kind: 'schedule', everyMinutes: 1 },
    action: { kind: 'notice', text: 'Lista preparada', email: 'recipient@example.com' } })
  for (const choice of ['reject', 'approve'] as const) {
    f.advance()
    await f.automations.sweep()
    await f.automations.process(f.tasks.at(-1)!)
    const run = (await f.store.history()).at(-1)!
    assert.equal(f.sent.length, 0)
    assert.equal(run.delivery?.state, 'pending')
    assert.equal((await f.automations.resolveEmail(run.id, choice)).delivery?.state, choice === 'approve' ? 'dry-run' : 'rejected')
    await assert.rejects(f.automations.resolveEmail(run.id, choice))
  }
  assert.deepEqual(f.sent, ['recipient@example.com'])
})

test('el monitor restringe destinos no públicos y URLs ambiguas', () => {
  for (const ip of ['127.0.0.1', '10.20.30.40', '169.254.169.254', '100.100.100.200', '::ffff:8.8.8.8']) assert.equal(publicAddress(ip), false)
  assert.equal(publicAddress('8.8.8.8'), true)
  for (const url of ['http://example.com', 'https://[::1]', 'https://127.1', 'https://example.com:444', 'https://me:pwd@example.com', 'https://metadata.google.internal.']) {
    assert.throws(() => monitorUrl(url))
  }
})
