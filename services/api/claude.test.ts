import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SubscriptionModel } from './claude.ts'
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
