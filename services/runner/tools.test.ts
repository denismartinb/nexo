import assert from 'node:assert/strict'
import test from 'node:test'
import { decide } from './policy.ts'
import { definitions } from './tools/index.ts'
import { MemoryRunnerStore } from './store.ts'
import { fetchPublic, markdown } from './tools/web-fetch.ts'
import type { ToolContext } from './tools/types.ts'

test('la política rechaza herramientas ajenas y permite shell solo si se habilita', () => {
  assert.equal(decide('Bash').decision, 'deny')
  assert.equal(decide('shell').decision, 'deny')
  assert.equal(decide('shell', { allowShell: true }).decision, 'allow')
  assert.deepEqual(decide('scripted_send', { scripted: true }), { decision: 'ask', risks: ['send'] })
  assert(Object.keys(definitions).every(name => decide(name, { allowShell: true }).decision === 'allow'))
})

test('valida las entradas de herramientas antes de ejecutarlas', () => {
  assert(!definitions.status_set.input.safeParse({ phrase: 'x'.repeat(81) }).success)
  assert(!definitions.plan_update.input.safeParse({ steps: [{ id: 'a', title: 'P', state: 'invalid' }] }).success)
  assert(!definitions.ask_user.input.safeParse({ question: '¿A?', answers: ['Una'] }).success)
  assert(!definitions.artifact_save.input.safeParse({ path: 'dist', title: 'Web', kind: 'execute' }).success)
})

test('corrige la presentación por complejidad y no vuelve a un nivel más simple', async () => {
  const store = new MemoryRunnerStore('m', { goal: 'Revisa mis notas', state: 'running' })
  const ctx = { store } as unknown as ToolContext
  const set = (plannedSteps: number, estimatedSeconds: number) => definitions.set_display.execute(ctx,
    { display: 'answer', reason: 'Por sus pasos', plannedSteps, estimatedSeconds }, 'display')
  assert.deepEqual(JSON.parse((await set(2, 12)).text), { display: 'line' })
  await definitions.line_update.execute(ctx, { phrase: 'Leyendo tus notas' }, 'line')
  assert.deepEqual(JSON.parse((await set(8, 80)).text), { display: 'plan' })
  assert.deepEqual(JSON.parse((await set(1, 3)).text), { display: 'plan' })
  assert.deepEqual(store.events.map(event => event.type), ['mission.display', 'line.updated', 'mission.display'])
})

test('propose_routine publica la tarjeta de la rutina que confirmó el servidor', async () => {
  const store = new MemoryRunnerStore('m', { goal: 'Vigila el precio', state: 'running' })
  const routineId = 'a90f14c3-7601-4ad0-8f13-bd99ab18ec43'
  const input = { title: 'Precio', instruction: 'Avísame si baja de 300 €', display: 'threshold', timezone: 'Europe/Madrid',
    trigger: { kind: 'watch', url: 'https://example.com/precio', everyMinutes: 1440 } }
  const ctx = { store, createRoutine: async (payload: unknown) => {
    assert.deepEqual(payload, { id: 'watch-price', input })
    return { routineId, title: 'Precio' }
  } } as unknown as ToolContext
  await definitions.propose_routine.execute(ctx, input, 'watch-price')
  assert.deepEqual(store.events.map(event => event.type === 'thread.item' && event.item),
    [{ kind: 'routine_card', id: 'watch-price', routineId }])
})

test('rechaza destinos no HTTPS o direcciones directas y convierte HTML sin scripts', async () => {
  for (const url of ['http://www.example.com', 'https://127.0.0.1', 'https://metadata.google.internal:443/#test']) {
    await assert.rejects(fetchPublic(url, new AbortController().signal), /URL HTTPS/)
  }
  assert.equal(markdown('<h1>Precios</h1><script>alert(1)</script><p>A &amp; B</p>'), '# Precios\n\nA & B')
})

test('show solo publica salidas válidas y aplica los valores por defecto del contrato', async () => {
  const store = new MemoryRunnerStore('m', { goal: 'Compara opciones', state: 'running' })
  const ctx = { store } as unknown as ToolContext
  await assert.rejects(definitions.show.execute(ctx, { component: 'products', props: {} }, 'invalid'))
  await definitions.show.execute(ctx, { component: 'products', props: { title: 'Opciones',
    items: [{ id: 'one', name: 'Cuaderno', price: 4, detail: 'Tapa dura' }] } }, 'valid')
  assert.equal(store.events.length, 1)
  const event = store.events[0]
  assert.ok(event.type === 'thread.item' && event.item.kind === 'output' && event.item.component === 'products')
  assert.equal(event.item.props.items[0].currency, 'EUR')
})

test('un gate fallido devuelve el diagnóstico al agente sin publicar ni invitarlo a repetir el mismo bucle', async () => {
  const problems = ['Lighthouse rendimiento 79 < 80.', 'Texto cortado en navegación móvil']
  const ctx = { project: { verify: async () => ({ ok: false, problems }) } } as unknown as ToolContext
  const result = await definitions.artifact_save.execute(ctx, {
    kind: 'web', title: 'Arquitectura', path: 'project', template: 'web',
  }, 'failed-gate')
  assert.equal(result.error, true)
  assert.deepEqual(JSON.parse(result.text).problems, problems)
  assert.match(JSON.parse(result.text).message, /no repitas artifact_save/)
})

test('si la corrección automática no se completa el agente recibe los problemas y la orden de corregir él', async () => {
  const problems = ['Tabla de coste sin desplazamiento en móvil']
  const ctx = { project: { verify: async () => ({ ok: false, problems, reason: 'revision_incomplete' }) } } as unknown as ToolContext
  const result = await definitions.artifact_save.execute(ctx, { kind: 'web', title: 'Coste', path: 'project', template: 'web' }, 'incomplete')
  assert.equal(result.error, true)
  const body = JSON.parse(result.text)
  assert.deepEqual(body.problems, problems)
  assert.match(body.message, /Corrige tú estos problemas editando los archivos de project\//)
  assert.match(body.message, /no se ha cambiado ningún archivo/)
  assert.doesNotMatch(body.message, /Se agotaron/)
  assert.deepEqual(Object.keys(body).sort(), ['message', 'problems'])
})

test('P16 · email_self: sin OK, sin destinatario en la entrada, una sola vez por llamada', async () => {
  const { executeTool } = await import('./tools/index.ts')
  assert.deepEqual(decide('email_self'), { decision: 'allow' })
  assert(!definitions.email_self.input.safeParse({ subject: 'S', body: 'B', to: 'otro@example.com' }).success, 'no admite destinatario')
  const store = new MemoryRunnerStore('m', { goal: 'Mándamelo por email', state: 'running' })
  const sent: unknown[] = []
  const ctx = { store, emailSelf: async (request: unknown) => { sent.push(request); return { sent: true, text: 'Email enviado.' } } } as unknown as ToolContext
  const first = await executeTool(ctx, 'email_self', 'toolu_1', { subject: 'Informe', body: 'LCP 2,1 s' })
  assert.equal(first.text, 'Email enviado.')
  const again = await executeTool(ctx, 'email_self', 'toolu_1', { subject: 'Informe', body: 'LCP 2,1 s' })
  assert.equal(again.text, 'Email enviado.')
  assert.deepEqual(sent, [{ id: 'toolu_1', subject: 'Informe', body: 'LCP 2,1 s' }])
  const off = await executeTool({ store } as unknown as ToolContext, 'email_self', 'toolu_2', { subject: 'S', body: 'B' })
  assert.equal(off.error, true)
  const refused = await executeTool({ store, emailSelf: async () => ({ sent: false, text: 'Se dio de baja.' }) } as unknown as ToolContext, 'email_self', 'toolu_3', { subject: 'S', body: 'B' })
  assert.equal(refused.error, true, 'si no sale, el agente lo ve como error y no dice que lo envió')
})

test('P17 · routine_record: sin OK, solo en ejecuciones de rutina, devuelve la comparación del servidor', async () => {
  const { executeTool } = await import('./tools/index.ts')
  assert.deepEqual(decide('routine_record'), { decision: 'allow' })
  const store = new MemoryRunnerStore('m', { goal: 'Mide el LCP cada mañana', state: 'running' })
  const recorded: unknown[] = []
  const ctx = { store, routineRecord: async (request: unknown) => { recorded.push(request); return { recorded: true, planFrozen: true, comparisons: [{ name: 'LCP', value: 2.4, first: false, mean7: 2, deltaPct: 20 }] } } } as unknown as ToolContext
  const result = await executeTool(ctx, 'routine_record', 'toolu_r1', { plan: '1. Medir', measurements: [{ name: 'LCP', value: 2.4, unit: 's' }], report: 'LCP 2,4 s' })
  assert.equal(result.error, undefined)
  assert.match(result.text, /"deltaPct":20/)
  assert.deepEqual(recorded, [{ plan: '1. Medir', measurements: [{ name: 'LCP', value: 2.4, unit: 's' }], report: 'LCP 2,4 s' }])
  assert(!definitions.routine_record.input.safeParse({ report: 'x', measurements: [{ name: 'LCP', value: Number.NaN }] }).success, 'solo números finitos')
  const off = await executeTool({ store } as unknown as ToolContext, 'routine_record', 'toolu_r2', { report: 'x' })
  assert.equal(off.error, true)
})

test('P18 · I-R2: rutina desatendida: «Empezar» se da por dado, una pregunta se contesta sola y lo que necesita a alguien no', async () => {
  const { unattendedAnswer } = await import('./runner.ts')
  const start = [{ id: 'start' }]
  assert.deepEqual(unattendedAnswer('plan-start-m-1', { kind: 'decision', options: start }), { choice: 'start', by: 'policy' })
  assert.deepEqual(unattendedAnswer('ficha-start-m-1', { kind: 'decision', options: start }), { choice: 'start', by: 'policy' })
  const question = unattendedAnswer('toolu_q', { kind: 'decision', options: [{ id: '1' }, { id: '2' }] })
  assert.equal(question?.choice, 'unattended')
  assert.match(question?.edit ?? '', /sin efectos fuera de Nexo/)
  assert.equal(unattendedAnswer('verify-3', { kind: 'blocker', options: [{ id: 'retry' }] }), undefined, 'un bloqueo sigue esperando')
  assert.equal(unattendedAnswer('toolu_a', { kind: 'decision', options: [{ id: '1' }], action: { kind: 'send' } }), undefined, 'una acción externa nunca')
  // El plan propuesto arranca solo cuando la respuesta es de la política.
  const { executeTool } = await import('./tools/index.ts')
  const store = new MemoryRunnerStore('m', { goal: 'Rutina', state: 'running', display: 'plan' } as never)
  const ctx = { store, missionId: 'm', ask: async () => ({ choice: 'start', by: 'policy' }) } as unknown as ToolContext
  const result = await executeTool(ctx, 'plan_set', 'toolu_p', { status: 'proposed', steps: [{ id: 'a', title: 'Medir', order: 1 }, { id: 'b', title: 'Informe', order: 2 }] })
  assert.equal(JSON.parse(result.text).status, 'running')
})
