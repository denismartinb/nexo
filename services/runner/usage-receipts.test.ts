import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import test, { type TestContext } from 'node:test'
import { callMeta, startModelRelay } from './model-relay.ts'
import { HttpRunnerStore, RunnerHttp } from './remote.ts'
import { ModelReceipts, ResponseUsage } from './usage-receipts.ts'

const sse = (type: string, data: object) => 'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...data }) + '\n\n'
const start = (id: string) => sse('message_start', { message: { id, usage: { input_tokens: 2, cache_creation_input_tokens: 5392, cache_read_input_tokens: 40587, output_tokens: 1 } } })
const delta = (output: number) => sse('message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: output } })
const stop = sse('message_stop', {})
const json = async (req: IncomingMessage) => { const chunks: Buffer[] = []; for await (const c of req) chunks.push(c); return JSON.parse(Buffer.concat(chunks).toString() || '{}') }

// API interna mínima con la misma semántica que recordTurn: un turnId se cobra una sola vez.
async function api(t: TestContext, model: (res: ServerResponse, call: number) => Promise<void> | void,
  options: { turn?: (turnId: string, attempt: number) => 'ok' | 'lost-ack' | 'down' | 'stop' } = {}) {
  const charged = new Map<string, { inputTokens: number; outputTokens: number; cachedTokens: number; cacheCreationTokens: number }>()
  const attempts = new Map<string, number>()
  let modelCalls = 0
  const server = createServer(async (req, res) => {
    const { payload } = await json(req)
    if (req.url === '/internal/model') { modelCalls++; res.writeHead(200, { 'content-type': 'text/event-stream' }); await model(res, modelCalls); return }
    if (req.url === '/internal/runner/turn') {
      const attempt = (attempts.get(payload.turnId) ?? 0) + 1
      attempts.set(payload.turnId, attempt)
      const mode = options.turn?.(payload.turnId, attempt) ?? 'ok'
      if (mode === 'down') { res.writeHead(503).end(); return }
      if (!charged.has(payload.turnId)) { const { turnId: _, ...tokens } = payload; charged.set(payload.turnId, tokens) }
      if (mode === 'lost-ack') { res.writeHead(503).end(); return }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ seq: 1, continue: mode !== 'stop' }))
      return
    }
    res.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port
  return { base, charged, attempts, calls: () => modelCalls }
}

async function relay(t: TestContext, base: string) {
  const http = new RunnerHttp(new URL(base), { userId: 'synthetic', missionId: 'm'.repeat(64), seq: 1 }, 'b'.repeat(64))
  const store = new HttpRunnerStore(http)
  const receipts = new ModelReceipts((turnId, usage) => store.recordTurn(usage, turnId), { attempts: 3, retryMs: 5 })
  const proxy = await startModelRelay(http, receipts)
  t.after(() => proxy.close())
  const ask = () => fetch(proxy.url + '/v1/messages', { method: 'POST', headers: { 'x-api-key': proxy.key, 'content-type': 'application/json' },
    body: JSON.stringify({ stream: true, messages: [] }) })
  return { receipts, ask }
}

test('el uso de una respuesta sale de message_delta aunque los frames lleguen partidos', () => {
  const usage = new ResponseUsage()
  const text = start('msg_a') + delta(4144) + stop
  let complete = false
  for (let i = 0; i < text.length; i += 7) complete = usage.push(text.slice(i, i + 7)) || complete
  assert.equal(complete, true)
  assert.equal(usage.id, 'msg_a')
  assert.deepEqual(usage.tokens, { input_tokens: 2, output_tokens: 4144, cache_read_input_tokens: 40587, cache_creation_input_tokens: 5392 })
})

test('retiene message_stop hasta confirmar el recibo y cobra el output final', async t => {
  let confirmedAt = 0
  const server = await api(t, res => { res.end(start('msg_final') + delta(6590) + stop) }, { turn: () => { confirmedAt = performance.now(); return 'ok' } })
  const { ask } = await relay(t, server.base)
  const response = await ask()
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let text = '', stopSeenAt = 0
  for (;;) { const { done, value } = await reader.read(); if (done) break; text += value; if (!stopSeenAt && text.includes('message_stop')) stopSeenAt = performance.now() }
  assert(confirmedAt > 0 && stopSeenAt >= confirmedAt)
  assert.deepEqual([...server.charged], [['model:msg_final', { inputTokens: 45981, outputTokens: 6590, cachedTokens: 40587, cacheCreationTokens: 5392 }]])
})

test('un acuse perdido se reintenta con el mismo recibo y se cobra una sola vez', async t => {
  const server = await api(t, res => { res.end(start('msg_retry') + delta(200) + stop) }, { turn: (_id, attempt) => attempt === 1 ? 'lost-ack' : 'ok' })
  const { ask, receipts } = await relay(t, server.base)
  assert.match(await (await ask()).text(), /message_stop/)
  assert.equal(server.attempts.get('model:msg_retry'), 2)
  assert.equal(server.charged.size, 1)
  assert.equal(receipts.blocked, false)
})

test('si el consumo no se confirma corta la respuesta y no permite más gasto', async t => {
  const server = await api(t, res => { res.end(start('msg_down') + delta(300) + stop) }, { turn: () => 'down' })
  const { ask, receipts } = await relay(t, server.base)
  const errors = t.mock.method(console, 'error', () => {})
  const first = await ask().then(r => r.text()).catch(() => 'cortada')
  assert(!first.includes('message_stop'))
  assert.equal(receipts.failed, true)
  assert.equal(server.charged.size, 0)
  assert.match(String(errors.mock.calls[0]?.arguments[0]), /"output_tokens":300/)
  const second = await ask()
  assert.equal(second.status, 400)
  await second.body?.cancel()
  assert.equal(server.calls(), 1)
})

test('al agotar el presupuesto entrega la respuesta ya pagada pero bloquea la siguiente', async t => {
  const server = await api(t, res => { res.end(start('msg_budget') + delta(50) + stop) }, { turn: () => 'stop' })
  const { ask, receipts } = await relay(t, server.base)
  assert.match(await (await ask()).text(), /message_stop/)
  assert.equal(receipts.stopped, true)
  assert.equal((await ask()).status, 400)
  assert.equal(server.calls(), 1)
})

test('una respuesta cortada por el cliente cobra la entrada ya consumida', async t => {
  const server = await api(t, res => { res.write(start('msg_cut')) })
  const { ask } = await relay(t, server.base)
  const response = await ask()
  const reader = response.body!.getReader()
  await reader.read()
  await reader.cancel()
  for (let i = 0; i < 100 && !server.charged.size; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(server.charged.get('model:msg_cut'), { inputTokens: 45981, outputTokens: 1, cachedTokens: 40587, cacheCreationTokens: 5392 })
})

test('SIGKILL del worker conserva los recibos confirmados y la reanudación no duplica cobro', { timeout: 20_000 }, async t => {
  const killed = Promise.withResolvers<void>()
  let worker: ReturnType<typeof spawn> | undefined
  const server = await api(t, (res, call) => {
    if (call === 1) { res.end(start('msg_one') + delta(4216) + stop); return }
    if (call === 2) { res.write(start('msg_two')); worker?.kill('SIGKILL'); killed.resolve(); return }
    res.end(start('msg_three') + delta(555) + stop)
  })
  const script = (requests: number) => `
    import { startModelRelay } from ${JSON.stringify(new URL('./model-relay.ts', import.meta.url).href)}
    import { HttpRunnerStore, RunnerHttp } from ${JSON.stringify(new URL('./remote.ts', import.meta.url).href)}
    import { ModelReceipts } from ${JSON.stringify(new URL('./usage-receipts.ts', import.meta.url).href)}
    const http = new RunnerHttp(new URL(${JSON.stringify(server.base)}), { userId: 'synthetic', missionId: '${'m'.repeat(64)}', seq: 1 }, '${'b'.repeat(64)}')
    const store = new HttpRunnerStore(http)
    const proxy = await startModelRelay(http, new ModelReceipts((id, usage) => store.recordTurn(usage, id)))
    for (let i = 0; i < ${requests}; i++) await (await fetch(proxy.url + '/v1/messages', { method: 'POST', headers: { 'x-api-key': proxy.key }, body: '{"stream":true}' })).text()
    proxy.close()`
  const run = (requests: number) => spawn(process.execPath, ['--input-type=module', '-e', script(requests)], { stdio: 'ignore' })
  worker = run(2)
  const [, [, signal]] = await Promise.all([killed.promise, once(worker, 'exit')])
  assert.equal(signal, 'SIGKILL')
  assert.deepEqual([...server.charged.keys()], ['model:msg_one'])
  const resumed = run(1)
  const [code] = await once(resumed, 'exit')
  assert.equal(code, 0)
  assert.deepEqual([...server.charged.keys()], ['model:msg_one', 'model:msg_three'])
  assert.equal(server.charged.get('model:msg_one')!.outputTokens, 4216)
  assert.equal([...server.attempts.values()].reduce((a, b) => a + b, 0), 2)
})

test('P03 · el recibo lleva esfuerzo, reintentos del SDK, latencia y motivo de parada (model.call)', async t => {
  const { base, charged } = await api(t, res => { res.end(start('msg_meta') + delta(30) + stop) })
  const http = new RunnerHttp(new URL(base), { userId: 'synthetic', missionId: 'm'.repeat(64), seq: 1 }, 'b'.repeat(64))
  const store = new HttpRunnerStore(http)
  const proxy = await startModelRelay(http, new ModelReceipts((turnId, usage, call) => store.recordTurn(usage, turnId, call), { attempts: 1 }))
  t.after(() => proxy.close())
  const response = await fetch(proxy.url + '/v1/messages', { method: 'POST',
    headers: { 'x-api-key': proxy.key, 'content-type': 'application/json', 'x-stainless-retry-count': '2' },
    body: JSON.stringify({ stream: true, messages: [], output_config: { effort: 'xhigh' } }) })
  await response.text()
  const receipt = charged.get('model:msg_meta') as unknown as { call: { effort: string; retries: number; stopReason: string; status: number; latencyMs: number } }
  assert.equal(receipt.call.effort, 'xhigh')
  assert.equal(receipt.call.retries, 2)
  assert.equal(receipt.call.stopReason, 'tool_use')
  assert.equal(receipt.call.status, 200)
  assert.ok(Number.isInteger(receipt.call.latencyMs) && receipt.call.latencyMs >= 0)
})

test('P03 · sin esfuerzo pedido se registra «default» y la respuesta JSON también trae su parada', () => {
  assert.deepEqual(callMeta({ messages: [] }, undefined, 429, 12), { effort: 'default', retries: 0, status: 429, latencyMs: 12 })
  assert.equal(callMeta(null, 'x', 200, 0).retries, 0)
  const usage = new ResponseUsage()
  usage.json(JSON.stringify({ type: 'message', id: 'msg_j', stop_reason: 'max_tokens', usage: { input_tokens: 3, output_tokens: 4 } }))
  assert.equal(usage.stopReason, 'max_tokens')
})

test('P27: el recibo lleva el modelo que respondió (flujo y JSON) para cobrarlo con su precio', async () => {
  const sse = new ResponseUsage()
  sse.push('event: message_start\ndata: {"type":"message_start","message":{"id":"m1","model":"claude-haiku-5-5","usage":{"input_tokens":10}}}\n\n')
  sse.push('event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":5}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n')
  assert.equal(sse.model, 'claude-haiku-5-5')
  const json = new ResponseUsage()
  json.json(JSON.stringify({ type: 'message', id: 'm2', model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 1 } }))
  assert.equal(json.model, 'claude-opus-5-5')
  const seen: unknown[] = []
  await new ModelReceipts(async (_id, _usage, call) => { seen.push(call); return true }).confirm(sse)
  assert.equal((seen[0] as { model?: string }).model, 'claude-haiku-5-5')
})
