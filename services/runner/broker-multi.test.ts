import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import test, { type TestContext } from 'node:test'
import type { GoogleAuth } from 'google-auth-library'
import { MODELS } from '../../packages/contracts/src/router.ts'
import { body, forwardedBetas, parseBetas, startBroker } from './broker.ts'
import { BROKER_MODELS, chooseModel, effortFor, normalizeModel } from './model-choice.ts'
import { callGemini, thinkingFor } from './gemini.ts'
import { turnLimits } from './model-limits.ts'

const dev19 = ['claude-opus-5-5', 'claude-haiku-5-5']

test('P06: lista permitida, normalización y decisión por modo', () => {
  assert.deepEqual([...BROKER_MODELS].sort(), ['claude-fable-5-2', 'claude-haiku-5-5', 'claude-opus-5-5', 'claude-sonnet-5-5'])
  assert.equal(normalizeModel('claude-haiku-5-5-20261101'), 'claude-haiku-5-5')
  assert.equal(normalizeModel('claude-opus-5-5[1m]'), 'claude-opus-5-5')
  assert.equal(normalizeModel('gpt-9'), undefined)
  assert.equal(normalizeModel('gemini-4-carbon'), undefined)
  // Apagado: siempre el de la misión, como antes de P06.
  assert.equal(chooseModel('claude-haiku-5-5', 'claude-opus-5-5').model, 'claude-opus-5-5')
  // Sombra: el de la misión, pero sabe qué habría hecho.
  const shadow = chooseModel('claude-haiku-5-5', 'claude-opus-5-5', { mode: 'shadow', allowed: dev19 as any })
  assert.deepEqual([shadow.model, shadow.changed], ['claude-opus-5-5', true])
  // Encendido: el pedido si está permitido y disponible; Sonnet no responde en dev19 → el de la misión.
  assert.equal(chooseModel('claude-haiku-5-5', 'claude-opus-5-5', { mode: 'on', allowed: dev19 as any }).model, 'claude-haiku-5-5')
  const sonnet = chooseModel('claude-sonnet-5-5', 'claude-opus-5-5', { mode: 'on', allowed: dev19 as any })
  assert.deepEqual([sonnet.model, sonnet.reason], ['claude-opus-5-5', 'el pedido no está disponible aquí'])
  assert.equal(chooseModel('gpt-9', 'claude-opus-5-5', { mode: 'on', allowed: dev19 as any }).reason, 'el pedido no está en la lista permitida')
  assert.throws(() => chooseModel('claude-opus-5-5', 'gpt-9'))
  // Esfuerzo explícito: el pedido si el modelo lo admite; «max» nunca en producción → el de por defecto.
  assert.equal(effortFor('claude-opus-5-5', 'high'), 'high')
  assert.equal(effortFor('claude-opus-5-5', 'max'), MODELS['claude-opus-5-5'].defaultEffort)
  assert.equal(effortFor('claude-haiku-5-5', undefined), MODELS['claude-haiku-5-5'].defaultEffort)
  assert.deepEqual(turnLimits('off'), { maxTurns: 30, outputTokens: 16_384 })
  assert.deepEqual(turnLimits('on'), { maxTurns: 40, outputTokens: 32_768 })
  assert.deepEqual(forwardedBetas(['a-1', 'context-management-2025-06-27'], parseBetas('context-management-2025-06-27, x y')), ['context-management-2025-06-27'])
})

async function rig(t: TestContext, broker: unknown) {
  const vertexCalls: { url: string; data: Record<string, any>; headers?: Record<string, string> }[] = []
  const auth = { getClient: async () => ({ request: async (input: typeof vertexCalls[number]) => {
    vertexCalls.push(input)
    return { status: 200, headers: new Headers({ 'content-type': 'application/json' }), data: Readable.from(['{"ok":true}']) }
  } }) } as unknown as GoogleAuth
  const callbacks = createServer(async (req, res) => {
    await body(req, 65_536)
    res.setHeader('content-type', 'application/json').end(JSON.stringify({ mission: { model: 'claude-opus-5-5' }, broker }))
  }).listen(0, '127.0.0.1')
  await once(callbacks, 'listening')
  t.after(() => { callbacks.closeAllConnections(); callbacks.close() })
  const geminiCalls: unknown[] = []
  const b = await startBroker({ callbacks: new URL('http://127.0.0.1:' + (callbacks.address() as { port: number }).port),
    project: 'test-project', auth, host: '127.0.0.1', port: 0, betas: parseBetas('context-management-2025-06-27'),
    gemini: (async (_a: unknown, _p: unknown, input: unknown) => { geminiCalls.push(input); return { text: 'ok', costCents: 0.1 } }) as any })
  t.after(b.close)
  const post = (path: string, payload: unknown, betas?: string[]) => fetch(`http://127.0.0.1:${b.port}${path}`, { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-nexo-runner-token': 'a'.repeat(64) },
    body: JSON.stringify({ launch: { userId: 'owner', missionId: 'm', seq: 1 }, payload, ...(betas ? { betas } : {}) }) })
  return { vertexCalls, geminiCalls, post }
}

const request = { model: 'claude-haiku-5-5', max_tokens: 100, messages: [{ role: 'user', content: 'hola' }], output_config: { effort: 'max' },
  context_management: { edits: [] } }

test('P06: con la bandera apagada el broker se comporta como antes (modelo de la misión, sin betas)', async t => {
  const { vertexCalls, post } = await rig(t, { mode: 'off', allowed: [] })
  const res = await post('/internal/model', request, ['context-management-2025-06-27'])
  assert.equal(res.status, 200); await res.text()
  assert.match(vertexCalls[0].url, /models\/claude-opus-5-5:rawPredict/)
  assert.equal(vertexCalls[0].data.context_management, undefined)
  assert.equal(vertexCalls[0].headers, undefined)
  assert.equal(vertexCalls[0].data.output_config.effort, 'max')
})

test('P06: en sombra registra la decisión y no cambia nada', async t => {
  const logs: string[] = []
  t.mock.method(console, 'log', (line: string) => { logs.push(line) })
  const { vertexCalls, post } = await rig(t, { mode: 'shadow', allowed: dev19 })
  await (await post('/internal/model', request)).text()
  assert.match(vertexCalls[0].url, /claude-opus-5-5/)
  const choice = JSON.parse(logs.find(l => l.includes('broker.choice'))!)
  assert.deepEqual([choice.model, choice.wanted, choice.changed, choice.mode], ['claude-opus-5-5', 'claude-haiku-5-5', true, 'shadow'])
})

test('P06: encendida usa el modelo pedido, fija el esfuerzo y deja pasar solo las betas de la lista', async t => {
  t.mock.method(console, 'log', () => {})
  const { vertexCalls, geminiCalls, post } = await rig(t, { mode: 'on', allowed: [...dev19, 'gemini-4-carbon'] })
  await (await post('/internal/model', request, ['context-management-2025-06-27', 'claude-code-20250219'])).text()
  assert.match(vertexCalls[0].url, /models\/claude-haiku-5-5:rawPredict/)
  assert.equal(vertexCalls[0].data.output_config.effort, MODELS['claude-haiku-5-5'].defaultEffort)
  assert.deepEqual(vertexCalls[0].data.context_management, { edits: [] })
  assert.deepEqual(vertexCalls[0].headers, { 'anthropic-beta': 'context-management-2025-06-27' })
  const g = await post('/internal/gemini', { model: 'gemini-4-carbon', effort: 'high', prompt: 'revisa' })
  assert.equal(g.status, 200)
  assert.equal((await g.json()).text, 'ok')
  assert.equal((geminiCalls[0] as { model: string }).model, 'gemini-4-carbon')
  assert.equal((await post('/internal/gemini', { model: 'gemini-4-neon', effort: 'high', prompt: 'x' })).status, 403)
})

test('P06: /internal/gemini cerrado con la bandera apagada', async t => {
  const { post } = await rig(t, { mode: 'off', allowed: [] })
  assert.equal((await post('/internal/gemini', { model: 'gemini-4-carbon', effort: 'high', prompt: 'x' })).status, 403)
})

test('P06: adaptador Gemini con esfuerzo, coste y reintento sin el parámetro de pensamiento si Vertex lo rechaza', async () => {
  const sent: any[] = []
  let reject = true
  const auth = { getClient: async () => ({ request: async (o: any) => {
    sent.push(o)
    if (reject && o.data.generationConfig.thinkingConfig) throw Object.assign(new Error('400'), { response: { status: 400 } })
    return { status: 200, data: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'pienso', thought: true }, { text: '{"ok":true}' }] } }],
      usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 50, thoughtsTokenCount: 50 } } }
  } }) } as unknown as GoogleAuth
  const logs: any[] = []
  const r = await callGemini(auth, 'p', { model: 'gemini-4-carbon', effort: 'high', prompt: 'x', json: true, thread: 'segunda_opinion' }, undefined, l => logs.push(l))
  assert.equal(r.text, '{"ok":true}')
  assert.equal(r.thinking, 'none')
  assert.deepEqual(r.usage, { input: 1000, output: 100 })
  assert.ok(r.costCents > 0)
  assert.match(sent[0].url, /locations\/global\/publishers\/google\/models\/gemini-4-carbon:generateContent/)
  assert.deepEqual(sent[0].data.generationConfig.thinkingConfig, { thinkingLevel: 'high' })
  assert.equal(sent[1].data.generationConfig.thinkingConfig, undefined)
  assert.ok(logs.some(l => l.event === 'gemini.param_rejected'))
  assert.ok(logs.some(l => l.event === 'model.call' && l.thread === 'segunda_opinion' && l.effort === 'high'))
  reject = false
  const ok = await callGemini(auth, 'p', { model: 'gemini-2.5-flash', effort: 'low', prompt: 'x' }, undefined, () => {})
  assert.equal(ok.thinking, 'budget')
  assert.deepEqual(thinkingFor('gemini-2.5-flash', 'low').thinkingConfig, { thinkingBudget: 0 })
  await assert.rejects(callGemini(auth, 'p', { model: 'claude-opus-5-5' as any, effort: 'high', prompt: 'x' }, undefined, () => {}))
})
