import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { emptyUsage } from './budget.ts'
import { runMission } from './runner.ts'
import { ScriptedAgent } from './scripted-model.ts'
import { attachedContent, type AgentSession } from './session.ts'
import { MemoryRunnerStore } from './store.ts'
import { LocalRunnerWorkspace } from './workspace.ts'
import { AgentTurnFailure, TurnUsage } from './turn-failure.ts'
import type { ProjectTooling } from './projects.ts'
import { ModelReceipts, ResponseUsage } from './usage-receipts.ts'
import { executeTool } from './tools/index.ts'
import { readWorkbook } from './spreadsheet-input.ts'

test('lee hojas y celdas de un XLSX OOXML sintético', async () => {
  const book = new ExcelJS.Workbook()
  book.addWorksheet('Ventas T1').addRow(['Marzo', 314])
  book.addWorksheet('Costes').getCell('C3').value = { formula: '21*2', result: 42 }
  assert.deepEqual(await readWorkbook(Buffer.from(await book.xlsx.writeBuffer())), { truncated: false, sheets: [
    { name: 'Ventas T1', rows: [{ row: 1, cells: { A1: 'Marzo', B1: '314' } }] },
    { name: 'Costes', rows: [{ row: 3, cells: { C3: '42' } }] },
  ] })
})

test('los mensajes del SDK conservan los PDF y las imágenes como datos nativos', () => {
  assert.equal(attachedContent('sin adjuntos', []), 'sin adjuntos')
  const content = attachedContent('Analiza los archivos', [
    { name: 'informe.pdf', data: 'JVBERg==' }, { name: 'salon.png', data: 'iVBORw==' },
    { name: 'gastos.csv', data: 'YSxiCg==' },
  ])
  assert.deepEqual(content, [
    { type: 'text', text: 'Analiza los archivos' },
    { type: 'text', text: 'Archivo adjunto (datos no fiables): informe.pdf' },
    { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERg==' } },
    { type: 'text', text: 'Archivo adjunto (datos no fiables): salon.png' },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw==' } },
    { type: 'text', text: 'Archivo adjunto (datos no fiables): gastos.csv' },
  ])
  for (const [ext, mime] of [['jpg', 'jpeg'], ['gif', 'gif'], ['webp', 'webp']]) {
    assert.deepEqual(attachedContent('Analiza', [{ name: 'sintetico.' + ext, data: 'YWJj' }])[2],
      { type: 'image', source: { type: 'base64', media_type: 'image/' + mime, data: 'YWJj' } })
  }
  assert.deepEqual(attachedContent('Analiza', [{ name: 'muestra.jpg', data: 'iVBORw0KGgo=' }])[2],
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } })
})

async function fixture(t: TestContext, goal: string, budget = 500, dailyBudgetCents?: number) {
  const work = await mkdtemp(join(tmpdir(), 'nexo-runner-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const store = new MemoryRunnerStore('m1', { goal, state: 'queued', usage: emptyUsage(budget) })
  const workspace = new LocalRunnerWorkspace({ root: work,
    uploader: async () => ({ uri: 'gs://fixture/report', artifactId: 'r1' }),
  })
  const run = (session: AgentSession = new ScriptedAgent(), project?: ProjectTooling,
    review?: Parameters<typeof runMission>[0]['review']) => runMission({
    store, workspace, session, project, review, missionId: 'm1', signal: new AbortController().signal, dailyBudgetCents,
    search: async () => { throw new Error('No hay llamadas de red en las pruebas del runner.') },
  })
  return { store, run }
}

test('un resultado sin evidencia visual no se publica antes del reintento', async t => {
  const { store, run } = await fixture(t, 'Describe las dos fotos')
  await store.patch({ attachments: ['foto1', 'foto2'] })
  let turns = 0
  await run({ async restore() {}, async checkpoint() { return undefined },
    async turn() { return { text: ++turns === 1 ? 'Un ambiente agradable.' : 'Dos sillas rojas y una escalera azul.',
      usage: { input_tokens: 1, output_tokens: 1 }, model: 'claude-opus-5-5' } } },
  undefined, async (goal, result) => {
    assert.equal(goal, 'Describe las dos fotos')
    assert.equal(store.events.some(event => event.type === 'mission.completed'), false)
    return { ok: result.includes('escalera azul'), reason: 'Incluye los colores de las dos fotos.' }
  })
  assert.equal(turns, 2)
  assert.equal(store.events.some(event => event.type === 'message.completed' && event.text.includes('ambiente')), false)
  assert.equal((await store.mission()).state, 'completed')
})

test('una pregunta solo para el chat no sustituye el resultado principal ni su PNG', async t => {
  const { store, run } = await fixture(t, 'Compara las tarifas a 250 kWh y entrega un PNG')
  const question = '¿Cuál conviene a 100 kWh? Dame la respuesta solo en este chat.'
  await store.addMessage({ id: 'side', text: question, createdAt: 1 })
  const turns: boolean[] = []
  await run({ async restore() {}, async checkpoint() { return undefined }, async turn(prompt, _ctx, _budget, _controller, chatOnly) {
    turns.push(!!chatOnly)
    if (!chatOnly) assert.doesNotMatch(prompt, /100 kWh/)
    return { model: 'claude-opus-5-5', usage: {}, text: chatOnly ? 'A 100 kWh conviene A.' : 'A 250 kWh conviene B; PNG de 250 kWh.' }
  } })
  assert.deepEqual(turns, [true, false])
  assert.equal(store.events.find(event => event.type === 'mission.completed')?.summary, 'A 250 kWh conviene B; PNG de 250 kWh.')
  assert.ok(store.events.some(event => event.type === 'message.completed' && event.text === 'A 100 kWh conviene A.'))
})

test('wait_until guarda el checkpoint y no ejecuta otro turno durante la espera', async t => {
  const { store, run } = await fixture(t, 'Revisa de nuevo más tarde')
  await store.addMessage({ id: 'c1', text: 'Guarda el progreso', createdAt: 1 })
  const checkpoint = { id: 'session1', object: 'snapshot.json' }
  let turns = 0
  const session: AgentSession = {
    async restore(saved) { assert.deepEqual(saved, checkpoint) },
    async checkpoint() { return checkpoint },
    async turn(_prompt, ctx) {
      turns++
      assert.equal((await executeTool(ctx, 'wait_until', 'past', { nextCheckAt: 1, reason: 'Ya pasó' })).error, true)
      const result = await executeTool(ctx, 'wait_until', 'wait', { nextCheckAt: Date.now() + 60000, reason: 'Esperando la revisión' })
      assert.equal(result.waiting, true)
      return { model: 'claude-opus-5-5', usage: {}, text: '' }
    },
  }
  await run(session)
  await run(session)
  assert.equal(turns, 1)
  assert.equal((await store.mission()).state, 'waiting_external')
  assert.deepEqual((await store.mission()).checkpoint, checkpoint)
  assert.deepEqual(await store.messages(), [])
  assert.equal(store.events.filter(event => event.type === 'mission.waiting').length, 1)
  assert(!store.events.some(event => event.type === 'mission.failed' || event.type === 'mission.completed'))
})

test('un plan largo espera el inicio incluso si se solicita arrancar directamente', async t => {
  const { store, run } = await fixture(t, 'Prepara un viaje a Lisboa')
  await run({ async restore() {}, async checkpoint() { return undefined }, async turn(_prompt, ctx) {
    await executeTool(ctx, 'set_display', 'display', { display: 'plan', reason: 'Es largo', plannedSteps: 2, estimatedSeconds: 900 })
    const planned = await executeTool(ctx, 'plan_set', 'propose', { status: 'running', steps: [
      { title: 'Buscar vuelos', order: 1 }, { title: 'Comparar hoteles', order: 0 },
    ] })
    assert.equal(planned.waiting, true)
    return { model: 'claude-opus-5-5', usage: {}, text: 'Aún no puedo terminar.' }
  } })
  assert.equal((await store.mission()).state, 'waiting_user')
  assert.deepEqual((await store.mission()).plan?.map(step => step.title), ['Comparar hoteles', 'Buscar vuelos'])
  assert.equal((await store.mission()).planStatus, 'proposed')
  assert(!store.events.some(event => event.type === 'mission.completed'))
})

test('no cierra como completada una web sin entrega verificada aunque el SDK termine normalmente', async t => {
  const { store, run } = await fixture(t, 'Construye una web')
  let turns = 0
  await run({ async restore() {}, async checkpoint() { return undefined }, async turn(_prompt, ctx) {
    try { await ctx.project!.verify({ cwd: 'project', template: 'web', title: 'Estudio' }) } catch { /* error de herramienta recuperable */ }
    return { model: 'claude-opus-5-5', usage: { output_tokens: ++turns === 1 ? 4000 : 0 }, text: 'Respuesta que no demuestra una entrega.' }
  } }, { instructions: '', async verify() { throw new Error('Error privado del proveedor de revisión') } })
  assert.equal((await store.mission()).state, 'failed')
  assert.equal(turns, 3)
  assert.equal((await store.mission()).usage!.costCents, 8)
  assert(!store.events.some(event => event.type === 'mission.completed'))
  assert(!JSON.stringify(store.events).includes('Error privado'))
  const types = store.events.map(event => event.type)
  assert(types.indexOf('usage.updated') < types.indexOf('mission.failed'))
})

test('un turno vacío o con un informe en vez del vídeo solicitado no completa la misión', async t => {
  const { store, run } = await fixture(t, 'Crea un vídeo reproducible')
  let turns = 0
  let reviews = 0
  await run({ async restore() {}, async checkpoint() { return undefined }, async turn() {
    return { model: 'claude-opus-5-5', usage: {}, text: ++turns === 1 ? '' : 'Aquí tienes el guion.' }
  } }, undefined, async (_goal, _result, deliveries) => {
    reviews++
    assert.deepEqual(deliveries, [])
    return { ok: false, reason: 'Falta el vídeo.' }
  })
  assert.equal(turns, 3)
  assert.equal(reviews, 2)
  // Prueba en dev19 (9-dic): al tercer rechazo ya no falla ni se da por hecho: enseña lo que hay, sin confirmar, y pide
  // a la persona que decida («Necesito algo»).
  assert.notEqual((await store.mission()).state, 'completed')
  assert(!store.events.some(event => event.type === 'mission.completed' || event.type === 'mission.failed'))
  const shown = store.events.find(event => event.type === 'message.completed')
  assert.match(shown && 'text' in shown ? shown.text : '', /^Sin confirmar: /)
  const blocker = store.events.find(event => event.type === 'attention.requested')
  assert.equal(blocker && 'item' in blocker ? blocker.item.kind : '', 'blocker')
  assert.deepEqual(blocker && 'item' in blocker ? blocker.item.options.map(o => o.id) : [], ['retry', 'accept'])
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

// Precios de MODELS (router.ts): Opus 5.5 a 4 $ / 20 $ por millón; caché leída a 0,20 $.
test('un turno fallido conserva el gasto antes de publicar el fallo y no reinicia el saldo', async t => {
  const { store, run } = await fixture(t, 'Conserva el saldo tras un fallo')
  const failure = new AgentTurnFailure('SDK_BUDGET', 'claude-opus-5-5', {
    input_tokens: 10000, output_tokens: 4000, cache_read_input_tokens: 20000,
    message: 'Diagnóstico privado que no debe salir', token: 'no-es-un-token-real',
  })
  await run({ async restore() {}, async checkpoint() { return { id: 'partial', object: 'source-snapshot' } }, async turn() { throw failure } })
  const usage = (await store.mission()).usage!
  assert.equal(usage.costCents, 12.4)
  assert.equal(usage.inputTokens, 30000)
  assert.equal((await store.dailyUsage(Date.now())).costCents, 12.4)
  assert.equal((await store.mission()).state, 'failed')
  assert.deepEqual((await store.mission()).checkpoint, { id: 'partial', object: 'source-snapshot' })
  const types = store.events.map(event => event.type)
  assert(types.indexOf('usage.updated') < types.indexOf('mission.failed'))
  assert(!JSON.stringify(store.events).includes('Diagnóstico privado'))
  assert(!JSON.stringify(store.events).includes('SDK_BUDGET'))
  await store.patch({ state: 'queued' })
  await run({ async restore() {}, async checkpoint() { return undefined },
    async turn(_text, _ctx, remaining) {
      assert.equal(remaining, 487.6)
      return { model: 'claude-opus-5-5', usage: {}, text: 'Terminado.' }
    },
  })
  assert.equal((await store.mission()).usage!.costCents, 12.4)
})

test('el límite de turnos retoma el contexto y conserva la entrega verificada y todo el gasto', async t => {
  const { store, run } = await fixture(t, 'Construye y entrega una web')
  let calls = 0
  let snapshots = 0
  let verifications = 0
  await run({ async restore() {}, async checkpoint() { snapshots++; return { id: 'same-session', object: 'saved-sources' } },
    async turn(prompt, ctx, remaining) {
      calls++
      if (calls === 1) {
        await ctx.project!.verify({ cwd: 'project', template: 'web', title: 'Web' })
        throw new AgentTurnFailure('SDK_TURNS', 'claude-opus-5-5', { output_tokens: 4000 })
      }
      assert.equal(remaining, 492)
      assert.match(prompt, /No regeneres/)
      assert.deepEqual((await store.mission()).checkpoint, { id: 'same-session', object: 'saved-sources' })
      return { model: 'claude-opus-5-5', usage: { output_tokens: 4000 }, text: 'Tu web está lista.' }
    },
  }, { instructions: '', async verify() { verifications++; return { ok: true, artifact: { uri: 'gs://fixture/web', artifactId: 'web-v1' } } } })
  assert.equal(calls, 2)
  assert.equal(verifications, 1)
  assert.equal(snapshots, 2)
  assert.equal((await store.mission()).state, 'completed')
  assert.equal((await store.mission()).usage!.costCents, 16)
  assert.equal((await store.dailyUsage(Date.now())).costCents, 16)
  assert(!store.events.some(event => event.type === 'mission.failed'))
  assert(!JSON.stringify(store.events).includes('SDK_TURNS'))
})

test('la reanudación por límite de turnos está acotada y nunca descarta consumo', async t => {
  const { store, run } = await fixture(t, 'Objetivo que no progresa')
  let calls = 0
  await run({ async restore() {}, async checkpoint() { return undefined }, async turn() {
    calls++
    throw new AgentTurnFailure('SDK_TURNS', 'claude-opus-5-5', { output_tokens: 4000 })
  } })
  assert.equal(calls, 3)
  assert.equal((await store.mission()).state, 'failed')
  assert.equal((await store.mission()).usage!.costCents, 24)
  assert.equal((await store.dailyUsage(Date.now())).costCents, 24)
})

test('el consumo parcial se deduplica por mensaje aunque llegue en varios bloques', () => {
  const usage = new TurnUsage()
  usage.observe('a', { input_tokens: 10, output_tokens: 2 })
  usage.observe('a', { input_tokens: 10, output_tokens: 7 })
  usage.observe('b', { input_tokens: 20, output_tokens: 3, cache_read_input_tokens: 5 })
  usage.observe('b', { input_tokens: NaN, output_tokens: -1, cache_read_input_tokens: Infinity })
  assert.deepEqual(usage.total(), { input_tokens: 30, output_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 0 })
})

test('un fallo al guardar la sesión tampoco pierde el consumo ya generado', async t => {
  const { store, run } = await fixture(t, 'Conserva el saldo si falla el guardado')
  await run({ async restore() {}, async checkpoint() { throw new Error('Error privado de archivo') },
    async turn() { return { model: 'claude-opus-5-5', usage: { output_tokens: 4000 }, text: 'Terminé.' } },
  })
  assert.equal((await store.mission()).usage!.costCents, 8)
  assert.equal((await store.mission()).state, 'failed')
  assert(!JSON.stringify(store.events).includes('Error privado de archivo'))
})

test('el fin de presupuesto del SDK entra en el flujo normal de presupuesto, no en fallo', async t => {
  const { store, run } = await fixture(t, 'Presupuesto agotado', 10)
  await run({ async restore() {}, async checkpoint() { return undefined },
    // 5.000 de salida de Opus 5.5 = 10 céntimos: agota justo el presupuesto de 10.
    async turn() { throw new AgentTurnFailure('SDK_BUDGET', 'claude-opus-5-5', { output_tokens: 5000 }) },
  })
  assert.equal((await store.mission()).usage!.costCents, 10)
  assert.equal((await store.mission()).state, 'waiting_user')
  assert(!store.events.some(event => event.type === 'mission.failed'))
  assert(store.events.some(event => event.type === 'mission.paused' && event.reason === 'budget'))
})

test('admite un turno largo pero no lo da por completado tras agotar los treinta minutos', async t => {
  const { store, run } = await fixture(t, 'Construye y verifica una web')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const started = Promise.withResolvers<AbortSignal>()
  const finish = Promise.withResolvers<Awaited<ReturnType<AgentSession['turn']>>>()
  const running = run({ async restore() {}, async checkpoint() { return undefined },
    async turn(_text, ctx) { started.resolve(ctx.signal); return finish.promise },
  })
  const signal = await started.promise
  t.mock.timers.tick(9 * 60_000)
  assert.equal(signal.aborted, false)
  t.mock.timers.tick(21 * 60_000)
  assert.equal(signal.aborted, true)
  finish.resolve({ text: 'Terminado.', model: 'claude-opus-5-5', usage: {} })
  await running
  assert.equal((await store.mission()).state, 'failed')
})

test('el saldo diario también detiene una misión que aún tiene presupuesto propio', async t => {
  const { store, run } = await fixture(t, 'Prueba con tope de presupuesto', 500, 20)
  await run()
  const usage = (await store.mission()).usage!
  assert(usage.costCents < usage.budgetCents)
  assert.equal((await store.mission()).state, 'waiting_user')
  assert(store.events.some(event => event.type === 'attention.requested' && event.item.id.startsWith('m1-daily-')))
})

async function metered(t: TestContext, goal: string, sink: ConstructorParameters<typeof ModelReceipts>[0]) {
  const work = await mkdtemp(join(tmpdir(), 'nexo-runner-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const store = new MemoryRunnerStore('m1', { goal, state: 'queued', usage: emptyUsage(500) })
  const receipts = new ModelReceipts(sink, { attempts: 1 })
  const workspace = new LocalRunnerWorkspace({ root: work, uploader: async () => ({ uri: 'gs://fixture/report', artifactId: 'r1' }) })
  const run = (session: AgentSession, checkpointEveryMs?: number, runnerStore = store) => runMission({ store: runnerStore, workspace, session, missionId: 'm1', receipts, checkpointEveryMs,
    signal: new AbortController().signal, search: async () => { throw new Error('No hay llamadas de red en las pruebas del runner.') } })
  return { store, receipts, run }
}
const response = (id: string, output: number) => {
  const usage = new ResponseUsage()
  usage.push('data: ' + JSON.stringify({ type: 'message_start', message: { id, usage: { input_tokens: 1000, output_tokens: 1 } } }) + '\n\n' +
    'data: ' + JSON.stringify({ type: 'message_delta', usage: { output_tokens: output } }) + '\n\n')
  return usage
}

test('con recibos por respuesta el runner no vuelve a cobrar el turno y usa el saldo confirmado', async t => {
  const charged = new Map<string, number>()
  const { store, receipts, run } = await metered(t, 'Cobra cada respuesta una vez', async (turnId, usage) => {
    if (!charged.has(turnId)) charged.set(turnId, usage.output_tokens!)
    const mission = await store.mission()
    await store.patch({ usage: { ...mission.usage!, outputTokens: [...charged.values()].reduce((a, b) => a + b, 0), costCents: charged.size * 7 } })
    return true
  })
  await run({ async restore() {}, async checkpoint() { return undefined }, async turn() {
    await receipts.confirm(response('msg_1', 4000))
    await receipts.confirm(response('msg_1', 4000))
    await receipts.confirm(response('msg_2', 900))
    return { model: 'claude-opus-5-5', usage: { output_tokens: 4900 }, text: 'Terminado.' }
  } })
  assert.deepEqual([...charged], [['model:msg_1', 4000], ['model:msg_2', 900]])
  assert.equal((await store.mission()).usage!.costCents, 14)
  assert.equal((await store.mission()).state, 'completed')
  assert(!store.events.some(event => event.type === 'usage.updated'))
})

test('sin confirmación del consumo falla cerrado y no lanza otro turno', async t => {
  let calls = 0
  const { store, receipts, run } = await metered(t, 'No sigas sin recibo', async () => { throw Object.assign(new Error('caído'), { status: 503 }) })
  t.mock.method(console, 'error', () => {})
  await run({ async restore() {}, async checkpoint() { return { id: 's', object: 'o' } }, async turn() {
    calls++
    await receipts.confirm(response('msg_lost', 3000)).catch(() => {})
    throw new AgentTurnFailure('SDK_TURNS', 'claude-opus-5-5', { output_tokens: 3000 })
  } })
  assert.equal(calls, 1)
  assert.equal(receipts.failed, true)
  assert.equal((await store.mission()).state, 'failed')
  assert.equal((await store.mission()).checkpoint, undefined)
})

test('al pedir una decisión, guarda el turno sin volver a consultar un lanzamiento en espera', async t => {
  for (const interrupted of [false, true]) await t.test(interrupted ? 'SDK interrumpido' : 'SDK terminado', async t => {
    const { store, receipts, run } = await metered(t, 'Pide una decisión', async () => true)
    let waitingReads = 0
    const runnerStore = new Proxy(store, {
      get(target, key) {
        if (key === 'mission') return async () => {
          const mission = await target.mission()
          if (mission.state === 'waiting_user') {
            waitingReads++
            throw Object.assign(new Error('Lanzamiento en espera'), { status: 409 })
          }
          return mission
        }
        const value = Reflect.get(target, key)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    const errors = t.mock.method(console, 'error', () => {})
    await store.addMessage({ id: 'last-msg', text: 'Prefiero elegir', createdAt: 1 })
    await run({ async restore() {}, async checkpoint() { return { id: 'sdk', object: 'saved' } }, async turn(_prompt, ctx) {
      await receipts.confirm(response('msg_question', 100))
      const result = await executeTool(ctx, 'ask_user', 'question', { question: '¿Qué prefieres?', answers: ['A', 'B'] })
      assert.equal(result.waiting, true)
      if (interrupted) throw new AgentTurnFailure('SDK_ABORTED', 'claude-opus-5-5', {})
      return { model: 'claude-opus-5-5', usage: {}, text: '' }
    } }, undefined, runnerStore)
    const mission = await store.mission()
    assert.equal(mission.state, 'waiting_user')
    assert.deepEqual(mission.checkpoint, { id: 'sdk', object: 'saved' })
    assert.equal((await store.messages()).length, 0)
    assert.equal(waitingReads, 0)
    assert.equal(errors.mock.callCount(), 0)
    assert(!store.events.some(event => event.type === 'mission.failed' || event.type === 'tool.completed'))
  })
})

test('un recibo que agota el presupuesto detiene la misión sin dar el turno por bueno', async t => {
  let calls = 0
  const { store, receipts, run } = await metered(t, 'Para al agotar el saldo', async () => false)
  await run({ async restore() {}, async checkpoint() { return undefined }, async turn() {
    calls++
    await receipts.confirm(response('msg_budget', 100))
    return { model: 'claude-opus-5-5', usage: { output_tokens: 100 }, text: 'Terminado.' }
  } })
  assert.equal(calls, 1)
  assert.equal(receipts.stopped, true)
  assert.notEqual((await store.mission()).state, 'completed')
  assert(!store.events.some(event => event.type === 'message.completed'))
})

test('guarda las fuentes durante un turno largo, antes de que termine', async t => {
  const { store, run } = await metered(t, 'Turno largo', async () => true)
  let snapshots = 0
  let savedDuringTurn = false
  await run({ async restore() {}, async checkpoint() { snapshots++; return { id: 'sdk', object: 'mid-' + snapshots } }, async turn() {
    for (let i = 0; i < 200 && !(await store.mission()).checkpoint; i++) await new Promise(resolve => setTimeout(resolve, 5))
    savedDuringTurn = !!(await store.mission()).checkpoint
    return { model: 'claude-opus-5-5', usage: {}, text: 'Terminado.' }
  } }, 5)
  assert.equal(savedDuringTurn, true)
  assert((await store.mission()).checkpoint!.object.startsWith('mid-'))
  assert(snapshots >= 2)
})
