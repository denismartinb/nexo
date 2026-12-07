import assert from 'node:assert/strict'
import { Automations, MemoryAutomations } from './automations.ts'
import type { Occurrence, Rule } from './automation-types.ts'
import { asUser } from './user-context.ts'
import { test } from './test-fixture.ts'

test('último resultado por rutina, sin límite global, sin solapes ni errores y sin depender del email', async () => {
  const store = new MemoryAutomations()
  const results = new Map<string, { state: string; result?: string }>([
    ['btc-old', { state: 'completed', result: 'Bitcoin: 89.000 €' }],
    ['btc-new', { state: 'completed', result: 'Bitcoin: 90.000 €' }],
    ['btc-running', { state: 'running' }], ['btc-failed', { state: 'failed' }],
    ['daily', { state: 'completed', result: 'Resumen diario' }],
  ])
  const automations = new Automations(store, { async create() { throw new Error('No debe crear misiones') } },
    { async enqueue() {}, async publish() {} }, { async send() { throw new Error('No debe enviar correo') } },
    undefined, Date.now, { async watch() { return undefined }, readMission: async id => results.get(id) })
  const makeRule = (id: string, userId = 'owner', kind: 'interval' | 'watch' = 'interval') => ({
    id, userId, title: id, revision: 1, createdAt: 1, active: true, nextAt: 100,
    trigger: kind === 'interval' ? { kind, everyMinutes: 5 } : { kind, everyMinutes: 5, url: 'https://example.org' },
    action: { kind: 'mission', goal: id },
  } as Rule)
  const seed = async (rule: Rule, runs: Partial<Occurrence>[]) => {
    await store.change(rule.id, rule.id, () => ({ value: undefined, rule }))
    for (const [i, input] of runs.entries()) {
      const run = { id: rule.id + i, ruleId: rule.id, userId: rule.userId, title: rule.title, kind: rule.trigger.kind,
        at: i + 1, state: 'fired', ...input } as Occurrence
      await store.change(rule.id, run.id, () => ({ value: undefined, run }))
    }
  }
  await asUser({ uid: 'owner', email: '' }, async () => {
    await seed(makeRule('bitcoin'), [
      { missionId: 'btc-old' }, { missionId: 'btc-new' }, { missionId: 'btc-running' }, { missionId: 'btc-failed' },
      ...Array.from({ length: 45 }, () => ({ state: 'ignored' as const, reason: 'overlap' as const })),
    ])
    await seed({ ...makeRule('diario'), active: false, nextAt: null }, [{ missionId: 'daily', at: 0 }])
    await seed(makeRule('aviso'), [{ notice: 'Llama al taller', delivery: { to: 'owner@example.org', state: 'rejected' } }])
    await seed(makeRule('tema', 'owner', 'watch'), [{ notice: 'Cambio en la página' }])
    assert.equal((await store.history()).some(run => run.missionId === 'daily'), false)
    const reminders = await automations.reminders(await automations.list())
    assert.deepEqual(reminders.map(run => [run.ruleId, run.preview]), [
      ['bitcoin', 'Bitcoin: 90.000 €'], ['aviso', 'Llama al taller'], ['diario', 'Resumen diario'],
    ])
    assert.equal(reminders[0].missionId, 'btc-new')
    assert.equal(store.exportUser('owner').occurrences.length, 52)
  })
  await asUser({ uid: 'someone-else', email: '' }, async () => {
    assert.deepEqual(await automations.reminders(await automations.list()), [])
    const runs = []
    for await (const run of store.reminderCandidates('bitcoin')) runs.push(run)
    assert.deepEqual(runs, [])
  })
})
