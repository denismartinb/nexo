import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CodeSubscriptionModel, SubscriptionModel } from './claude.ts'
import { Problem, type Mission } from './mission.ts'

test('solo activa el respaldo Claude→Gemini si la misión lo autoriza y el presupuesto reserva saldo', async () => {
  let calls = 0
  let status = 429
  let available = true
  let budgetRequests = 0
  const api = { ask: async () => { throw new Problem(status, 'Claude no disponible') } }
  const vertex = { ask: async () => { calls++; return 'Respuesta de Gemini' } }
  const budget = { reserve: async (_id: string, cap: number) => { budgetRequests++; assert.equal(cap, 30); return available } }
  const mission = { id: 'mission', execution: { provider: 'claude' } } as Mission
  await assert.rejects(new SubscriptionModel(api, vertex, budget, mission).reply('objetivo', 'pregunta', []))
  assert.equal(budgetRequests, 0)
  mission.execution = { provider: 'claude', fallbackCents: 30 }
  assert.equal(await new SubscriptionModel(api, vertex, budget, mission).reply('objetivo', 'pregunta', []), 'Respuesta de Gemini')
  available = false
  await assert.rejects(new SubscriptionModel(api, vertex, budget, mission).reply('objetivo', 'pregunta', []))
  status = 403
  await assert.rejects(new SubscriptionModel(api, vertex, budget, mission).reply('objetivo', 'pregunta', []))
  assert.equal(calls, 1)
  assert.equal(budgetRequests, 2)
})

test('código usa Claude Pro y solo cambia a Gemini 2.5 Pro ante cuota, registrando el modelo', async () => {
  let status = 0
  let fallback = 0
  const claude = { ask: async () => {
    if (status) throw new Problem(status, 'Claude no disponible')
    return '[]'
  } }
  const gemini = { ask: async () => { fallback++; return '[]' } }
  const mission = { events: [] } as unknown as Mission
  const model = new CodeSubscriptionModel(claude, gemini, mission)
  const generate = () => model.projectManifest('web', [], new AbortController().signal)
  assert.deepEqual(await generate(), [])
  for (const error of [409, 502, 503, 504]) {
    status = error
    await assert.rejects(generate(), { status: error })
  }
  assert.equal(fallback, 0)
  status = 429
  assert.deepEqual(await generate(), [])
  assert.equal(fallback, 1)
  assert.deepEqual(mission.events.map(({ type, detail }) => [type, detail]), [
    ['step.model', 'build: Claude Pro'],
    ['step.model_fallback', 'build: Claude Pro → Gemini 2.5 Pro (cuota)'],
    ['step.model', 'build: Gemini 2.5 Pro'],
  ])
})

test('Claude recibe el esquema y la replanificación tolera texto alrededor del JSON', async () => {
  const plan = { cause: 'integration', instruction: 'Extraer el módulo', paths: ['src/App.jsx'],
    add: [{ path: 'src/Reserva.jsx', purpose: 'Implementa Reserva' }] }
  const model = new CodeSubscriptionModel({ ask: async (_instruction, input) => {
    assert.ok((input as { responseSchema?: unknown }).responseSchema)
    return 'Propuesta de reparación:\n```json\n' + JSON.stringify(plan) + '\n```\nFin.'
  } }, { ask: async () => { throw Error('Sin respaldo') } }, { events: [] } as unknown as Mission)
  assert.deepEqual(await model.projectRepair({ goal: 'web', design: [], manifest: [], files: {}, diagnostic: 'fallo',
    strategy: 'replan', repeated: false, failure: 'preview' }, new AbortController().signal), plan)
})

test('el generador limita por esquema el array de comprobaciones del manifiesto', async () => {
  const manifest = [{ path: 'src/App.jsx', purpose: 'Encabezado Hola' }]
  const model = new CodeSubscriptionModel({ ask: async (_instruction, data) => {
    const request = data as { responseSchema: Record<string, unknown>; input: { manifest: typeof manifest } }
    assert.equal(request.responseSchema.type, 'array')
    assert.equal(request.responseSchema.maxItems, 6)
    assert.deepEqual(request.input.manifest, manifest)
    return '[{"kind":"role","role":"heading","name":"Hola"}]'
  } }, { ask: async () => { throw Error('Sin respaldo') } }, { events: [] } as unknown as Mission)
  assert.deepEqual(await model.projectChecks('web', {}, manifest), [{ kind: 'role', role: 'heading', name: 'Hola' }])
})
