import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import type { GoogleAuth } from 'google-auth-library'
import { emptyUsage } from './budget.ts'
import { ModelLimiter, backoffMs, fallbackOrder, handoffPrompt, parseConcurrency } from './reliability.ts'
import { runMission } from './runner.ts'
import type { AgentSession } from './session.ts'
import { MemoryRunnerStore } from './store.ts'
import { AgentTurnFailure } from './turn-failure.ts'
import { startVertex } from './vertex.ts'
import { LocalRunnerWorkspace } from './workspace.ts'

test('P07: espera con retry-after, orden de reserva y límites por entorno', () => {
  assert.equal(backoffMs(1, '3'), 3000)
  assert.equal(backoffMs(1, '999'), 20_000)
  assert.equal(backoffMs(1, null, () => 0.5), 1000)
  assert.equal(backoffMs(3, null, () => 0.5), 4000)
  // dev19 hoy: no hay reserva para Opus (Haiku no sustituye a un ejecutor).
  assert.deepEqual(fallbackOrder('claude-opus-5-5', ['claude-opus-5-5', 'claude-haiku-5-5']), [])
  // Con todo activado: primero el nivel más cercano, a igualdad el de más nivel.
  assert.deepEqual(fallbackOrder('claude-opus-5-5', ['claude-opus-5-5', 'claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2']),
    ['claude-fable-5-2', 'claude-sonnet-5-5'])
  assert.deepEqual(fallbackOrder('claude-sonnet-5-5', ['claude-opus-5-5', 'claude-fable-5-2', 'gemini-4-carbon']), ['claude-opus-5-5', 'claude-fable-5-2'])
  assert.deepEqual(parseConcurrency('claude-opus-5-5=4, gpt=3, claude-haiku-5-5=x'), { 'claude-opus-5-5': 4 })
  assert.match(handoffPrompt('Busca hoteles', 'claude-opus-5-5', 'claude-sonnet-5-5', 'Llevo 3'), /Opus 5\.5[\s\S]*Sonnet 5\.5[\s\S]*Busca hoteles[\s\S]*Llevo 3[\s\S]*No repitas acciones externas/)
})

test('P07: el limitador por modelo encola por orden, libera una sola vez y devuelve false al agotar la espera', async () => {
  const limiter = new ModelLimiter({ 'claude-opus-5-5': 1 })
  const first = await limiter.acquire('claude-opus-5-5')
  assert.ok(first)
  const order: string[] = []
  const second = limiter.acquire('claude-opus-5-5').then(r => { order.push('b'); return r })
  const third = limiter.acquire('claude-opus-5-5').then(r => { order.push('c'); return r })
  assert.equal(await limiter.acquire('claude-opus-5-5', 10), false)
  assert.ok(await limiter.acquire('claude-haiku-5-5')) // otro modelo no espera
  first(); first()
  const b = await second
  assert.deepEqual(order, ['b'])
  assert.equal(limiter.inFlight('claude-opus-5-5'), 1)
  ;(b as () => void)()
  ;((await third) as () => void)()
  assert.deepEqual(order, ['b', 'c'])
  assert.equal(limiter.inFlight('claude-opus-5-5'), 0)
})

function vertexAuth(statuses: number[]) {
  const calls: number[] = []
  const auth = { getClient: async () => ({ request: async () => {
    const status = statuses[calls.length] ?? 200
    calls.push(status)
    if (status !== 200) throw Object.assign(new Error(String(status)), { response: { status, headers: new Headers({ 'retry-after': '0' }), data: Readable.from([]) } })
    return { status: 200, headers: new Headers({ 'content-type': 'application/json' }), data: Readable.from(['{"ok":true}']) }
  } }) } as unknown as GoogleAuth
  return { auth, calls }
}
const send = (proxy: { url: string; key: string }) => fetch(proxy.url + '/v1/messages', { method: 'POST',
  headers: { 'content-type': 'application/json', 'x-api-key': proxy.key }, body: JSON.stringify({ max_tokens: 10, messages: [] }) })

test('P07: la pasarela reintenta 429/529 con el mismo modelo y no reintenta un 400', async t => {
  t.mock.method(console, 'log', () => {})
  const ok = vertexAuth([429, 529])
  const proxy = await startVertex(ok.auth, 'fixture')
  t.after(proxy.close)
  const res = await send(proxy)
  assert.equal(res.status, 200)
  assert.equal(await res.text(), '{"ok":true}')
  assert.deepEqual(ok.calls, [429, 529, 200])
  const bad = vertexAuth([400])
  const proxy2 = await startVertex(bad.auth, 'fixture')
  t.after(proxy2.close)
  assert.equal((await send(proxy2)).status, 400)
  assert.deepEqual(bad.calls, [400])
  const exhausted = vertexAuth([529, 529, 529, 529, 529])
  const proxy3 = await startVertex(exhausted.auth, 'fixture')
  t.after(proxy3.close)
  assert.equal((await send(proxy3)).status, 529)
  assert.equal(exhausted.calls.length, 4)
})

test('P07: saturación persistente → hilo nuevo con el modelo de reserva y traspaso escrito', async t => {
  t.mock.method(console, 'info', () => {})
  const work = await mkdtemp(join(tmpdir(), 'nexo-p07-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const store = new MemoryRunnerStore('m1', { goal: 'Prepara el informe', state: 'queued', usage: emptyUsage(500) })
  const workspace = new LocalRunnerWorkspace({ root: work, uploader: async () => ({ uri: 'gs://f/r', artifactId: 'r1' }) })
  let model = 'claude-opus-5-5'
  const prompts: string[] = []
  const session: AgentSession = { async restore() {}, async checkpoint() { return undefined },
    async turn(prompt) {
      prompts.push(prompt)
      if (model === 'claude-opus-5-5') throw new AgentTurnFailure('SDK_API', model, {})
      return { model, usage: { input_tokens: 1, output_tokens: 1 }, text: 'Informe listo.' }
    } }
  await runMission({ store, workspace, session, missionId: 'm1', signal: new AbortController().signal,
    search: async () => { throw new Error('sin red') },
    fallback: async () => { const from = model; model = 'claude-sonnet-5-5'; return { from, to: model } } })
  assert.equal((await store.mission()).state, 'completed')
  assert.equal(prompts.length, 2)
  assert.match(prompts[1], /^Traspaso: esta misión la llevaba Opus 5\.5[\s\S]*Prepara el informe/)
})

test('P07: sin reserva disponible falla como antes, sin bucles', async t => {
  const work = await mkdtemp(join(tmpdir(), 'nexo-p07-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const store = new MemoryRunnerStore('m1', { goal: 'Prepara el informe', state: 'queued', usage: emptyUsage(500) })
  const workspace = new LocalRunnerWorkspace({ root: work, uploader: async () => ({ uri: 'gs://f/r', artifactId: 'r1' }) })
  let turns = 0, asked = 0
  const session: AgentSession = { async restore() {}, async checkpoint() { return undefined },
    async turn() { turns++; throw new AgentTurnFailure('SDK_API', 'claude-opus-5-5', {}) } }
  await runMission({ store, workspace, session, missionId: 'm1', signal: new AbortController().signal,
    search: async () => { throw new Error('sin red') }, fallback: async () => { asked++; return undefined } }).catch(() => {})
  assert.equal(turns, 1)
  assert.equal(asked, 1)
  assert.notEqual((await store.mission()).state, 'completed')
})
