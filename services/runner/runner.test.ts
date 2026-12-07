import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { emptyUsage } from './budget.ts'
import { runMission } from './runner.ts'
import { ScriptedAgent } from './scripted-model.ts'
import type { AgentSession } from './session.ts'
import { MemoryRunnerStore } from './store.ts'
import { definitions, executeTool } from './tools/index.ts'
import { LocalRunnerWorkspace } from './workspace.ts'

async function fixture(t: TestContext, goal: string, budget = 500, dailyBudgetCents?: number) {
  const work = await mkdtemp(join(tmpdir(), 'nexo-runner-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const store = new MemoryRunnerStore('m1', { goal, state: 'queued', usage: emptyUsage(budget) })
  const workspace = new LocalRunnerWorkspace({ root: work,
    uploader: async () => ({ uri: 'gs://fixture/report', artifactId: 'r1' }),
  })
  const run = (session: AgentSession = new ScriptedAgent(), browser?: Parameters<typeof runMission>[0]['browser']) => runMission({
    store, workspace, session, missionId: 'm1', signal: new AbortController().signal, dailyBudgetCents, browser,
    search: async () => { throw new Error('No hay llamadas de red en las pruebas del runner.') },
  })
  return { store, run }
}

test('habilita browser_step para descubrir el sitio del login aunque la misión no tenga URL', async t => {
  const { store, run } = await fixture(t, 'Haz login en Marca Aurora')
  assert.match(definitions.browser_step.description, /credenciales del origen del formulario/)
  assert.match(definitions.browser_step.description, /No puedes consultar el llavero ni afirmar que no hay una credencial guardada/)
  await store.patch({ browserDiscovery: true })
  const action = { kind: 'navigate', url: 'https://www.example.com/' }
  let opened = false
  await run({
    async turn(prompt, ctx) {
      assert.match(prompt, /sitio oficial/)
      assert.match(prompt, /sigue su enlace de acceso/)
      assert.match(prompt, /prioriza el acceso a la cuenta/)
      assert.match(prompt, /la referencia pertenece a ese enlace en la última observación/)
      assert.match(prompt, /no pruebes enlaces de productos/)
      assert.match(prompt, /Verifica el origen del formulario/)
      const step = await executeTool(ctx, 'browser_step', 'open-homepage', { action })
      assert.equal(step.error, undefined)
      assert.match(step.text, /Área de clientes/)
      return { text: 'Portada abierta.', usage: {}, model: 'scripted' }
    },
    restore: async () => {}, checkpoint: async () => undefined,
  }, async request => {
    assert.deepEqual(request.action, action)
    assert.equal(request.revision, undefined)
    opened = true
    return { phase: 'agent', tree: 'link Área de clientes' }
  })
  assert.equal(opened, true)
  assert.equal((await store.mission()).state, 'completed')
})

test('incorpora y confirma una corrección que llegó durante el turno', async t => {
  const { store, run } = await fixture(t, 'Compara varias opciones')
  const scripted = new ScriptedAgent()
  await run({
    async turn(input, ctx) {
      const result = await scripted.turn(input, ctx)
      if (!store.inbox.size) await store.addMessage({ id: 'c1', text: 'solo opciones gratuitas', createdAt: 1 })
      return result
    },
    restore: id => scripted.restore(id), checkpoint: () => scripted.checkpoint(),
  })
  const plan = store.events.filter(event => event.type === 'plan.updated')
  assert.equal(plan.length, 2)
  assert.equal(plan.at(-1)?.steps[0].title, 'Comparar solo opciones gratuitas')
  assert.ok(store.inbox.get('c1')?.deliveredAt)
  assert.equal((await store.mission()).state, 'completed')
  assert.deepEqual(store.events.map(event => event.seq), store.events.map((_, i) => i + 1))
})

test('suspende el envío simulado y aplica el texto exacto aprobado al reanudar', async t => {
  const { store, run } = await fixture(t, 'Envía un correo')
  await run()
  assert.equal((await store.mission()).state, 'waiting_user')
  const item = await store.attention('scripted-send')
  assert.equal(item?.preview?.type, 'text')
  assert.ok(!store.events.some(event => event.type === 'tool.completed' && event.tool === 'scripted_send'))
  assert.ok(item)
  await store.setAttention({ ...item, state: 'resolved', resolution: { choice: 'approve', edit: 'Texto editado', by: 'user' } })
  await run()
  const sends = store.events.filter(event => event.type === 'tool.completed' && event.tool === 'scripted_send')
  assert.equal(sends.length, 1)
  assert.equal(sends[0].type === 'tool.completed' && sends[0].summary, 'Texto editado')
  assert.equal((await store.mission()).state, 'completed')
})

test('publica el coste por turno y se detiene al alcanzar el presupuesto', async t => {
  const { store, run } = await fixture(t, 'Prueba con tope de presupuesto', 20)
  await run()
  assert.equal((await store.mission()).state, 'waiting_user')
  assert.equal((await store.attention('m1-budget-20'))?.state, 'open')
  assert.ok(store.events.some(event => event.type === 'usage.updated' && event.usage.costCents >= 20))
  assert.ok(store.events.some(event => event.type === 'mission.paused' && event.reason === 'budget'))
})

test('los fallos internos no incluyen datos técnicos en los eventos de usuario', async t => {
  const { store, run } = await fixture(t, 'Prueba un fallo')
  await run({ async restore() {}, async checkpoint() { return undefined },
    async turn() { throw new Error('Diagnóstico técnico que no debería aparecer') },
  })
  assert.equal((await store.mission()).state, 'failed')
  assert.ok(!JSON.stringify(store.events).includes('Diagnóstico técnico'))
})

test('registra el fallo del primer turno sin incluir el error ni los datos de la misión', async t => {
  const warn = t.mock.method(console, 'warn', () => {})
  const { store, run } = await fixture(t, 'objetivo privado')
  await run({ async restore() {}, async checkpoint() { return undefined },
    async turn() { throw new Error('clave privada') },
  })
  assert.equal((await store.mission()).state, 'failed')
  assert.deepEqual(warn.mock.calls.map(call => JSON.parse(call.arguments[0])), [
    { event: 'runner.first_turn_failed', missionId: 'm1', reason: 'turn_error' },
  ])
})

test('el saldo diario también detiene una misión que aún tiene presupuesto propio', async t => {
  const { store, run } = await fixture(t, 'Prueba con tope de presupuesto', 500, 20)
  await run()
  const usage = (await store.mission()).usage!
  assert(usage.costCents < usage.budgetCents)
  assert.equal((await store.mission()).state, 'waiting_user')
  assert(store.events.some(event => event.type === 'attention.requested' && event.item.id.startsWith('m1-daily-')))
})
