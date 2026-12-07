import assert from 'node:assert/strict'
import { test } from './test-fixture.ts'
import { operate, type BrowserView } from './browser.ts'
import { generateCanvas } from './canvas.ts'
import { conversationOutput, Threads } from './conversation.ts'
import { ModelCatalog } from './model-catalog.ts'
import { AnthropicVertex, modelOutputTokens, modelResponseDiagnostic, vertexReviewMaxTokens, type Model } from './model.ts'
import { Engine } from './engine.ts'
import { MemoryStore } from './store.ts'
import { GcsOutputStore, MemoryOutputStore } from './outputs.ts'
import { Problem } from './mission.ts'

const node = (id: string, dependsOn: string[] = []) => ({ id, title: id, instruction: 'Redactar', tool: 'draft' as const, dependsOn, risks: [] })
const model = (run: Model['run']): Model => ({ plan: async () => [node('first'), node('last', ['first'])], run,
  expand: async () => { throw new Error('Not used') }, verify: async () => ({ ok: true, reason: 'Completo' }), reply: async () => 'Respuesta' })

test('navegador y Lienzo aceptan JSON con explicación y Markdown', async () => {
  const observation: BrowserView = { id: 'test', revision: 1, phase: 'agent', expiresAt: 0,
    url: 'https://example.com/', title: 'Example', text: 'Example', fields: [], forms: [] }
  const result = await operate({ open: async () => observation,
    action: async (_, actor, action) => {
      assert.equal(actor, 'agent')
      assert.equal(action.kind, 'finish')
      return { ...observation, phase: 'finished', summary: 'Observado' }
    },
  }, { prompt: async () => 'Respuesta:\n```json\n{"kind":"finish","summary":"Observado"}\n```' }, 'test', observation.url, 'Leer')
  assert.equal(result, 'Observado')
  const content = { title: 'Informe', sections: [{ title: 'Resumen', body: 'Contenido' }] }
  assert.deepEqual(await generateCanvas({ goal: 'Informe', steps: {} }, async () => '```json\n' + JSON.stringify(content) + '\n```', async () => ({})), content)
})

test('las marcas de misión o proyecto con explicación escalan sin mostrar texto interno', () => {
  for (const [text, project] of [['MISION Prepararé el informe', undefined], ['MISION\nHace falta investigar', undefined],
    ['PROYECTO_WEB Crearé una web', 'web'], ['PROYECTO_WEB\nImplementaré el diseño', 'web']]) {
    const seen: string[] = [], output = conversationOutput(text => seen.push(text))
    for (const char of text!) output.push(char)
    const result = output.finish(text!)
    assert.equal(result.escalate, true)
    assert.equal('project' in result ? result.project : undefined, project)
    assert.equal(result.answer, '')
    assert.deepEqual(seen, [])
  }
  assert.equal(conversationOutput(() => {}).finish('MISIONES es una palabra').escalate, false)
})

test('el catálogo vence en sesenta segundos, deduplica y se invalida al cambiar la cuenta', async () => {
  let now = 1000, probes = 0, connected = false
  const catalog = new ModelCatalog({ project: 'test', clock: () => now,
    candidates: [{ id: 'gemini-2.5-flash', label: 'Gemini', publisher: 'google', location: 'global', model: 'gemini-2.5-flash' }],
    claudeStatus: async () => ({ state: connected ? 'connected' : 'disconnected', canSubmit: connected }),
    probe: async () => { probes++; return { available: true } },
  })
  await Promise.all(Array.from({ length: 8 }, () => catalog.list()))
  assert.equal(probes, 1)
  now += 59_999
  await catalog.list()
  assert.equal(probes, 1)
  now++
  await catalog.list()
  assert.equal(probes, 2)
  connected = true
  catalog.invalidate()
  const attached = await catalog.list()
  assert.equal(attached.default, 'claude-opus-5-5')
  assert.equal(attached.models[0].available, true)
  connected = false
  catalog.invalidate()
  assert.equal((await catalog.list()).models[0].available, false)
})

test('los diagnósticos de dos respuestas Anthropic paralelas nunca se cruzan', async () => {
  const provider = new AnthropicVertex({ project: 'test', model: 'claude-test', auth: {
    getClient: async () => ({ request: async ({ data }: any) => {
      const goal = JSON.parse(data.messages[0].content).goal
      await Promise.resolve()
      return { data: { content: [{ type: 'text', text: 'invalid-' + goal }], stop_reason: 'stop-' + goal } }
    } }),
  } as any })
  const results = await Promise.allSettled([provider.plan('first'), provider.plan('second')])
  for (const [i, result] of results.entries()) {
    assert.equal(result.status, 'rejected')
    if (result.status === 'rejected') {
      const key = i ? 'second' : 'first'
      assert.equal(modelResponseDiagnostic(result.reason)?.text_preview, 'invalid-' + key)
      assert.equal(modelResponseDiagnostic(result.reason)?.stop_reason, 'stop-' + key)
    }
  }
  assert.equal(provider.lastResponseDiagnostic(), undefined)
})

test('el presupuesto de salida se configura una vez y mantiene el override de revisión', () => {
  assert.equal(modelOutputTokens({}), 16_000)
  assert.equal(modelOutputTokens({ NEXO_MAX_OUTPUT_TOKENS: '24000' }), 24_000)
  assert.equal(modelOutputTokens({ NEXO_MAX_OUTPUT_TOKENS: '-1' }), 16_000)
  assert.equal(vertexReviewMaxTokens({ kind: 'review' }, { NEXO_MAX_OUTPUT_TOKENS: '24000' }), 24_000)
  assert.equal(vertexReviewMaxTokens({ kind: 'review' }, { NEXO_MAX_OUTPUT_TOKENS: '24000', NEXO_VERTEX_REVIEW_MAX_TOKENS: '32000' }), 32_000)
})

test('cancelar aborta la llamada activa y no genera reintentos ni salidas tardías', async () => {
  const store = new MemoryStore()
  let began!: () => void
  const started = new Promise<void>(resolve => { began = resolve })
  let signal: AbortSignal | undefined
  const provider = model(async (_, _step, _inputs, _progress, context) => {
    signal = context?.signal
    began()
    return new Promise<string>((_, reject) => { signal!.addEventListener('abort', () => reject(signal!.reason), { once: true }) })
  })
  const engine = new Engine(store, provider)
  const { id } = await engine.create('cancel-signal', { goal: 'Informe largo' })
  await engine.work(id)
  const work = engine.work(id)
  await started
  await engine.cancel(id)
  await work
  assert.equal(signal?.aborted, true)
  const saved = (await store.read(id))!
  assert.equal(saved.state, 'cancelled')
  assert.equal(saved.retrying, undefined)
  assert.equal(saved.events.at(-1)?.type, 'mission.cancelled')
})

test('una salida UTF-8 mayor de 28 KB llega completa a dependencias, revisión y descarga', async () => {
  const text = '漢'.repeat(20_000), store = new MemoryStore(), outputs = new MemoryOutputStore()
  const provider = model(async (_, step, inputs) => {
    if (step.id === 'last') assert.ok(inputs.join('\n').includes(text))
    return text
  })
  provider.verify = async (_, result) => { assert.equal(result, text); return { ok: true, reason: 'Completo' } }
  const engine = new Engine(store, provider, Date.now, undefined, undefined, undefined, undefined, outputs)
  const { id } = await engine.create('large-output', { goal: 'Resultado completo' })
  for (let i = 0; i < 4; i++) await engine.work(id)
  const saved = (await store.read(id))!
  assert.equal(saved.state, 'completed')
  assert.ok(Buffer.byteLength(saved.steps.last.output!) < 28_000)
  assert.equal(saved.steps.last.outputRef?.bytes, 60_000)
  assert.equal(await engine.readOutput(id, saved.steps.last.outputRef!.sha256), text)
  await assert.rejects(engine.readOutput('other-mission', saved.steps.last.outputRef!.sha256), { status: 404 })
})

test('GCS guarda objetos inmutables, admite reintentos y verifica integridad', async () => {
  const items = new Map<string, string>()
  const outputs = new GcsOutputStore('unused', {
    put: async (key, text, contentType, generation) => {
      assert.equal(contentType, 'text/plain; charset=utf-8')
      assert.equal(generation, '0')
      if (items.has(key)) throw new Problem(409, 'Already exists')
      items.set(key, text); return '1'
    }, read: async key => items.get(key)!,
  })
  const ref = await outputs.put('mission', 'step', 'Contenido')
  assert.deepEqual(await outputs.put('mission', 'step', 'Contenido'), ref)
  assert.equal(await outputs.read(ref), 'Contenido')
  items.set(ref.key, 'Manipulado')
  await assert.rejects(outputs.read(ref), /integridad/)
})

test('Threads en memoria conserva turnos, versiones, enlaces y exclusión mutua sin Firestore', async () => {
  const threads = new Threads('no-cloud', true)
  const first = await threads.begin('one', 'gemini', 'Primer mensaje')
  await assert.rejects(threads.begin('one', 'claude', 'Segundo paralelo'), { status: 409 })
  const artifact = { title: 'Informe', sections: [{ title: 'Resumen', body: 'Primera versión' }] }
  await threads.finish('one', first.token, { role: 'assistant', text: 'Hecho' }, artifact)
  await assert.rejects(threads.finish('one', first.token, { role: 'assistant', text: 'Duplicado' }), { status: 409 })
  const second = await threads.begin('one', 'gemini', 'Amplíalo')
  assert.ok(second.messages.at(-1)!.text.includes('Primera versión'))
  await threads.finish('one', second.token, { role: 'assistant', text: 'Ampliado' }, { ...artifact, title: 'Informe 2' })
  await threads.restoreArtifact('one', 1)
  assert.equal((await threads.read('one'))!.activeArtifact, 1)
  assert.equal((await threads.readArtifact('one', 2))!.title, 'Informe 2')
  await threads.link('one', 'mission')
  await threads.link('one', 'mission')
  const read = (await threads.read('one'))!
  assert.equal(read.messages.filter(message => message.missionId === 'mission').length, 1)
  read.messages.length = 0
  assert.ok((await threads.read('one'))!.messages.length > 0)
  assert.equal((await threads.list())[0].title, 'Primer mensaje')
})
