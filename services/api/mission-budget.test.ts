// P24 · Coste detrás de `budget.ok`: tope por perfil, OK con la cifra antes de empezar (I-G1, E-G1, M2-g),
// nueva pregunta si la estimación se queda corta y pausa con resumen de lo gastado. En sombra solo se registra.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BUDGET_CENTS, BUDGET_MARGIN, DEV19_AVAILABLE, formatCents } from '../../packages/contracts/src/router.ts'
import { loadConfig } from './config.ts'
import { budgetStep, missionBudgetPlan } from './mission-budget.ts'
import { createServices } from './services.ts'
import type { F1Mission } from './runner-store.ts'

const M2 = 'Desarrolla una webapp que permita almacenar gastos personales, clasificarlos y enviar alertas por email. Diseña también la UX inspirada en la UI/UX de Apple'
// El modelo guionizado convierte «enviar» en una petición de envío; para las ejecuciones completas se usa la misma app sin ese verbo.
const M2_RUN = M2.replace('enviar alertas por email', 'avisar por email')
const uid = 'local-owner'

async function withServices(work: (context: ReturnType<typeof createServices>, logs: Record<string, unknown>[]) => Promise<void>) {
  const context = createServices(loadConfig({ NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENGINE: 'runner',
    NPM_REGISTRY: 'https://nexo-agente-npm-proxy.nexo-agente-runner.svc.cluster.local:8443',
    NEXO_RUNNER_STORE_URL: 'https://nexo-agente-api.nexo-agente-runner.svc.cluster.local:8443' }))
  const logs: Record<string, unknown>[] = []
  const quiet = console.log
  console.log = (line: unknown, ...rest: unknown[]) => {
    if (typeof line === 'string' && line.startsWith('{"event":')) logs.push(JSON.parse(line))
    else quiet(line, ...rest)
  }
  try { await work(context, logs) } finally { console.log = quiet }
}
const create = (context: ReturnType<typeof createServices>, key: string, goal: string) =>
  context.createRunnerMission(uid, key, { goal, quality: 'rapida', attachments: [], execution: { provider: 'gemini' } }, { byRule: false })
async function until(context: ReturnType<typeof createServices>, id: string, state: F1Mission['state']) {
  const deadline = Date.now() + 3000
  do {
    const mission = await context.runner!.read(uid, id)
    if (mission?.state === state) return mission
    await new Promise(resolve => setTimeout(resolve, 20))
  } while (Date.now() < deadline)
  assert.fail('Misión no llegó a ' + state + ' (está en ' + (await context.runner!.read(uid, id))?.state + ')')
}

test('P24 · U-C1: tope por perfil; OK por encima del tope o de 3 $; el OK autoriza lo estimado con un 30 % de margen', () => {
  const app = missionBudgetPlan(M2, 'on', [...DEV19_AVAILABLE])
  assert.equal(app.profileCents, BUDGET_CENTS.app)
  assert.ok(app.estCents > 300 && app.estCents < BUDGET_CENTS.app, 'M2 cabe en el tope de app pero pasa de 3 $: ' + app.estCents)
  assert.equal(app.needsOk, true)
  assert.equal(missionBudgetPlan(M2_RUN, 'on', [...DEV19_AVAILABLE]).needsOk, true)
  assert.equal(app.capCents, Math.ceil(app.estCents * BUDGET_MARGIN))
  assert.equal(budgetStep(app), Math.ceil(app.estCents / 2))
  const hotels = missionBudgetPlan('Busca hoteles del 12 al 16 en el centro de Oviedo para 3 personas por menos de 100 € por noche y persona', 'on', [...DEV19_AVAILABLE])
  assert.deepEqual([hotels.needsOk, hotels.capCents], [false, BUDGET_CENTS.multi])
  const quick = missionBudgetPlan('¿Qué hora es en Tokio?', 'on', [...DEV19_AVAILABLE])
  assert.deepEqual([quick.needsOk, quick.capCents, budgetStep(quick)], [false, BUDGET_CENTS.simple, BUDGET_CENTS.simple])
  assert.equal(formatCents(589.2), '5,89 $')
})

test('P24 · I-G1, E-G1, M2-g: encendida, M2 pide OK con la cifra antes de empezar; «Empezar» lanza con el tope acordado', async () => {
  await withServices(async (context, logs) => {
    await context.flags.set('budget.ok', 'on', 'global')
    const mission = await create(context, 'p24-m2-start-0001', M2_RUN)
    assert.equal(mission.state, 'waiting_user', 'no arranca sin OK')
    assert.equal(mission.jobToken, undefined, 'ningún trabajo puede informar gasto antes del OK')
    const plan = mission.budgetPlan!
    assert.equal(mission.usage.budgetCents, plan.capCents)
    const events = await context.runner!.store.events(uid, mission.id)
    const { CHECKS } = await import(new URL('../../evals/v22/checks.mjs', import.meta.url).href) as
      { CHECKS: Record<string, (run: { events: unknown[] }) => { ok: boolean; why: string }> }
    assert.equal(CHECKS.asksBudgetFirst({ events }).ok, true, 'la comprobación de la batería M2-g pasa')
    const [item] = await context.runner!.attention(uid)
    assert.equal(item.id, 'budget-start-' + mission.id)
    assert.equal(item.title, 'Esto costará unos ' + formatCents(plan.estCents) + '. ¿Empiezo?')
    assert.ok(item.preview?.type === 'text' && item.preview.content.includes('Construir y probar') &&
      item.preview.content.includes(formatCents(plan.capCents)), 'reparto por fases y tope')
    await assert.rejects(context.runner!.message(uid, mission.id, { text: 'Empieza ya', attachments: [] }), /pregunta del presupuesto/,
      'escribir no se salta el OK')
    await context.runner!.resolve(uid, item.id, { choice: 'start' })
    const done = await until(context, mission.id, 'completed')
    assert.ok(done.usage.costCents <= plan.estCents * BUDGET_MARGIN, 'M2-g: coste real ≤ 1,3 × estimado')
    assert.ok(logs.some(line => line.event === 'budget.plan' && line.mode === 'on' && line.needsOk === true))
    assert.ok(logs.some(line => line.event === 'budget.actual' && line.missionId === mission.id && line.estCents === plan.estCents))
  })
})

test('P24: «No, déjalo» cancela sin lanzar nada', async () => {
  await withServices(async context => {
    await context.flags.set('budget.ok', 'on', 'global')
    const mission = await create(context, 'p24-m2-cancel-001', M2)
    await context.runner!.resolve(uid, 'budget-start-' + mission.id, { choice: 'cancel' })
    const cancelled = (await context.runner!.read(uid, mission.id))!
    assert.equal(cancelled.state, 'cancelled')
    assert.equal(cancelled.usage.costCents, 0)
    assert.equal(cancelled.launchSeq, 1)
    assert.equal((await context.runner!.attention(uid)).length, 0)
  })
})

test('P24 · I-G1: a mitad, al llegar al tope, pausa con resumen de lo gastado; «Seguir» amplía un tramo y «Parar aquí» cancela', async () => {
  await withServices(async (context, logs) => {
    await context.flags.set('budget.ok', 'on', 'global')
    const going = await create(context, 'p24-inflado-go-01', 'Comprueba presupuesto inflado')
    assert.equal(going.budgetPlan?.needsOk, false, 'encargo sencillo: sin OK previo')
    assert.equal(going.usage.budgetCents, BUDGET_CENTS.simple, 'tope del perfil, no el plano de 5 $')
    const paused = await until(context, going.id, 'waiting_user')
    assert.equal(paused.usage.costCents, BUDGET_CENTS.simple)
    const [blocker] = await context.runner!.attention(uid)
    assert.equal(blocker.title, 'He llegado al tope: llevo 1,50 $. ¿Sigo hasta 3,00 $?')
    assert.ok(blocker.preview?.type === 'text' && /Gastado: 1,50 \$ de un tope de 1,50 \$/.test(blocker.preview.content) &&
      /Por modelo:/.test(blocker.preview.content), 'resumen de lo gastado')
    assert.deepEqual(blocker.options.map(option => option.id), ['increase', 'stop'])
    await assert.rejects(context.runner!.message(uid, going.id, { text: 'Sigue', attachments: [] }), /pregunta del presupuesto/)
    await context.runner!.resolve(uid, blocker.id, { choice: 'increase' })
    const done = await until(context, going.id, 'completed')
    assert.equal(done.usage.budgetCents, 2 * BUDGET_CENTS.simple)
    assert.ok(logs.some(line => line.event === 'budget.paused' && line.missionId === going.id))

    const stopping = await create(context, 'p24-inflado-stop1', 'Comprueba presupuesto inflado otra vez')
    await until(context, stopping.id, 'waiting_user')
    const [second] = await context.runner!.attention(uid)
    await context.runner!.resolve(uid, second.id, { choice: 'stop' })
    const stopped = (await context.runner!.read(uid, stopping.id))!
    assert.equal(stopped.state, 'cancelled')
    assert.equal(stopped.usage.costCents, BUDGET_CENTS.simple, 'no gasta más tras parar')
  })
})

test('P24: con OK previo, si la estimación se queda corta la pausa lo dice y vuelve a preguntar', async () => {
  await withServices(async context => {
    await context.flags.set('budget.ok', 'on', 'global')
    const mission = await create(context, 'p24-m2-short-0001', M2_RUN + ' (presupuesto inflado)')
    await context.runner!.resolve(uid, 'budget-start-' + mission.id, { choice: 'start' })
    const paused = await until(context, mission.id, 'waiting_user')
    const plan = paused.budgetPlan!
    assert.ok(paused.usage.costCents <= plan.capCents)
    const blocker = (await context.runner!.attention(uid)).find(item => item.missionId === mission.id)!
    assert.match(blocker.title, /^Mi estimación se quedó corta: llevo .+ \$\. ¿Sigo hasta .+ \$\?$/)
    assert.equal(plan.asks, 1)
  })
})

test('P24 en sombra: se estima y se registra, pero ni pregunta ni cambia el tope; apagada no hay plan', async () => {
  await withServices(async (context, logs) => {
    await context.flags.set('budget.ok', 'shadow', 'global')
    const shadow = await create(context, 'p24-m2-shadow-001', M2_RUN)
    assert.equal(shadow.state, 'queued')
    assert.equal(shadow.usage.budgetCents, context.runner!.missionBudget)
    assert.equal(shadow.budgetPlan?.mode, 'shadow')
    assert.ok(logs.some(line => line.event === 'budget.plan' && line.mode === 'shadow' && line.needsOk === true && line.appliedCents === context.runner!.missionBudget))
    await until(context, shadow.id, 'completed')
    assert.ok(logs.some(line => line.event === 'budget.actual' && line.missionId === shadow.id && line.mode === 'shadow'))
    await context.flags.set('budget.ok', null, 'global')
    const off = await create(context, 'p24-m2-off-000001', M2)
    assert.equal(off.budgetPlan, undefined)
    assert.equal(off.state, 'queued')
  })
})
