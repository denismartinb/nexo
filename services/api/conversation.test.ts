import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import { readClaudeStream } from './claude.ts'
import { conversationOutput } from './conversation.ts'
import {
  anthropicText, anthropicVertexTimeoutMs, AnthropicVertex, ModelFormatError, OpenAIOnVertex, parseModelJson,
  reviewVerdictSchema, Vertex, vertexReviewMaxTokens, VertexQuotaError,
} from './model.ts'

test('emite la respuesta de chat sin mostrar el marcador ni esperar al resultado', () => {
  const deltas: string[] = []
  const output = conversationOutput(delta => deltas.push(delta))
  output.push('CH')
  output.push('AT\nHola')
  assert.deepEqual(deltas, ['Hola'])
  output.push(' mundo')
  assert.deepEqual(output.finish('CHAT\nHola mundo'), { answer: 'Hola mundo', escalate: false })
  assert.deepEqual(deltas, ['Hola', ' mundo'])
})

test('escala solo ante la marca completa, sin crear una misión a partir de una cita o salida parcial', () => {
  const output = conversationOutput(() => assert.fail('La marca no se muestra'))
  output.push('MISION')
  assert.equal(output.finish('MISION').escalate, true)
  assert.equal(output.finish('La palabra MISION').escalate, false)
  const project = conversationOutput(() => assert.fail('No muestra la marca de proyecto'))
  project.push('PROYECTO_')
  project.push('WEB')
  assert.deepEqual(project.finish('PROYECTO_WEB'), { escalate: true, project: 'web', answer: '' })
})

test('separa el gráfico validado del texto incluso si la marca llega fragmentada', () => {
  const chart = { title: 'Incidencias', points: [{ label: 'A', value: 0 }, { label: 'B', value: 12 }] }
  const deltas: string[] = []
  const output = conversationOutput(delta => deltas.push(delta))
  const json = JSON.stringify(chart)
  for (const delta of ['CHAT\nDatos', '\nNEXO_', 'CHART\n', json]) output.push(delta)
  assert.deepEqual(deltas, ['Datos'])
  assert.deepEqual(output.finish('CHAT\nDatos\nNEXO_CHART\n' + json), { escalate: false, answer: 'Datos', chart })
  assert.deepEqual(output.finish('CHAT\nDatos\nNEXO_CHART\n{"points":[]}'), { escalate: false, answer: 'Datos' })
})

test('anuncia el Lienzo mientras genera, valida el artefacto y no transmite su JSON', () => {
  const artifact = { title: 'Diseño', sections: [{ title: 'Portada', body: 'Ideas para la portada.' }] }
  const seen: string[] = []
  const output = conversationOutput(delta => seen.push(delta), () => seen.push('Lienzo'))
  const text = 'CHAT\nPropuesta\nNEXO_ARTIFACT\n' + JSON.stringify(artifact)
  output.push(text.slice(0, 20))
  output.push(text.slice(20))
  assert.deepEqual(seen, ['Propuesta', 'Lienzo'])
  assert.deepEqual(output.finish(text), { escalate: false, answer: 'Propuesta', artifact })
  assert.deepEqual(output.finish('CHAT\nPropuesta\nNEXO_ARTIFACT\n{"html":"<script>x</script>"}'), { escalate: false, answer: 'Propuesta' })
  const direct = conversationOutput(() => assert.fail('No transmite JSON sin introducción'))
  direct.push('CHAT\nNEXO_ART')
  direct.push('IFACT\n' + JSON.stringify(artifact))
  assert.deepEqual(direct.finish('CHAT\nNEXO_ARTIFACT\n' + JSON.stringify(artifact)), { escalate: false, answer: 'He preparado un artefacto.', artifact })
})

test('acepta JSON envuelto por Markdown y diagnostica JSON incompleto', () => {
  assert.deepEqual(parseModelJson('\x60\x60\x60json\n{"ok":true}\n\x60\x60\x60'), { ok: true })
  assert.throws(() => parseModelJson('{"ok":'), ModelFormatError)
})

test('extrae el primer JSON balanceado de los bloques de texto Anthropic', () => {
  const plan = [{ id: 'draft', title: 'Preparar', instruction: 'Redactar', tool: 'draft', dependsOn: [], risks: [] }]
  const text = anthropicText([
    { type: 'thinking', text: 'razonamiento que no se debe parsear' },
    { type: 'text', text: 'Plan propuesto:\n```json\n' + JSON.stringify(plan) + '\n```\nfin' },
  ])
  assert.deepEqual(parseModelJson(text), plan)
})

test('el veredicto acepta el payload ok/reason, claves extra y reason opcional', () => {
  const payload = '{"ok":true,"reason":"Cumple el objetivo."}'
  assert.deepEqual(reviewVerdictSchema.parse(parseModelJson(payload)), { ok: true, reason: 'Cumple el objetivo.' })
  assert.deepEqual(reviewVerdictSchema.parse({ ok: true, source: 'review' }), {
    ok: true, reason: 'Sin observaciones adicionales.', source: 'review',
  })
})

test('la cuota agotada de Vertex se clasifica como error 429 reintentable', () => {
  const error = new VertexQuotaError()
  assert.equal(error.status, 429)
  assert.equal(error.message, 'Cuota de Vertex agotada para este modelo; reintentando…')
})

test('AnthropicVertex usa global por defecto y limita el esfuerzo en JSON', async () => {
  let request: { url: string; data: Record<string, any>; timeout: number } | undefined
  const auth = {
    getClient: async () => ({
      request: async (options: { url: string; data: Record<string, any>; timeout: number }) => {
        request = options
        return { data: { content: [{ type: 'text', text: '{"ok":true}' }], stop_reason: 'end_turn' } }
      },
    }),
  } as any
  const model = new AnthropicVertex({ project: 'test', model: 'claude-opus-5-5', auth })
  await model.prompt('plan', {}, true)
  assert.match(request!.url, /^https:\/\/aiplatform\.googleapis\.com\/v1\/projects\/test\/locations\/global\//)
  assert.equal(request!.data.max_tokens, 16_000)
  assert.deepEqual(request!.data.output_config, { effort: 'low' })
  assert.equal(request!.timeout, anthropicVertexTimeoutMs(true))
})

test('registra latencia y uso por paso, y limita el esfuerzo del texto a medium', async () => {
  let request: { url: string; data: Record<string, any>; timeout: number } | undefined
  const auth = {
    getClient: async () => ({
      request: async (options: { url: string; data: Record<string, any>; timeout: number }) => {
        request = options
        return {
          data: {
            content: [{ type: 'text', text: 'Resultado del análisis' }],
            stop_reason: 'end_turn',
            usage: { input_tokens: 321, output_tokens: 54 },
          },
        }
      },
    }),
  } as any
  const model = new AnthropicVertex({ project: 'test', model: 'claude-opus-5-5', auth })
  const logs: string[] = []
  const originalLog = console.log
  console.log = ((...args: unknown[]) => { logs.push(String(args[0])) }) as typeof console.log
  try {
    await model.run('Objetivo', {
      id: 'analisis', title: 'Análisis', instruction: 'Analiza', tool: 'research', dependsOn: [], risks: [],
    }, [], undefined, { missionId: 'mission-1' })
  } finally {
    console.log = originalLog
  }
  assert.equal(request!.data.max_tokens, 16_000)
  assert.equal(request!.timeout, anthropicVertexTimeoutMs(false))
  assert.deepEqual(request!.data.output_config, { effort: 'medium' })
  const log = JSON.parse(logs[0]!)
  assert.equal(log.event, 'anthropic_vertex.model_call')
  assert.equal(log.model, 'claude-opus-5-5')
  assert.equal(log.kind, 'step')
  assert.equal(log.mission_id, 'mission-1')
  assert.equal(typeof log.latency_ms, 'number')
  assert.equal(log.stop_reason, 'end_turn')
  assert.equal(log.input_tokens, 321)
  assert.equal(log.output_tokens, 54)
  assert.equal(log.effort, 'medium')
})

test('registra el modelo efectivo de cada respuesta de Vertex y recurre al configurado si falta', async t => {
  const replies = ['claude-opus-5-5-vertex-revision', undefined]
  const auth = {
    getClient: async () => ({
      request: async () => ({
        data: { model: replies.shift(), content: [{ type: 'text', text: 'Resultado' }], stop_reason: 'end_turn' },
      }),
    }),
  } as any
  const model = new AnthropicVertex({ project: 'test', model: 'claude-opus-5-5', auth })
  const log = t.mock.method(console, 'log', () => {})
  await model.prompt('Una petición', {})
  await model.prompt('Otra petición', {})
  assert.deepEqual(log.mock.calls.map(call => JSON.parse(call.arguments[0]).model), [
    'claude-opus-5-5-vertex-revision', 'claude-opus-5-5',
  ])
})

test('amplía y configura el presupuesto de tokens para revisiones y entregables finales', async () => {
  assert.equal(vertexReviewMaxTokens({ kind: 'review' }, {}), 16_000)
  assert.equal(vertexReviewMaxTokens({ kind: 'step', final: true }, {}), 16_000)
  assert.equal(vertexReviewMaxTokens({ kind: 'step' }, {}), undefined)
  assert.equal(vertexReviewMaxTokens({ kind: 'review' }, { NEXO_VERTEX_REVIEW_MAX_TOKENS: '12000' }), 12_000)

  const anthropicRequests: { data: Record<string, any> }[] = []
  const anthropicAuth = {
    getClient: async () => ({
      request: async (options: { data: Record<string, any> }) => {
        anthropicRequests.push(options)
        return { data: { content: [{ type: 'text', text: '{"ok":true,"reason":"Cumple"}' }], stop_reason: 'end_turn' } }
      },
    }),
  } as any
  const anthropic = new AnthropicVertex({ project: 'test', model: 'claude-opus-5-5', auth: anthropicAuth })
  const originalLog = console.log
  console.log = (() => {}) as typeof console.log
  try {
    await anthropic.verify('Objetivo', 'Entregable', { kind: 'review' })
    await anthropic.run('Objetivo', {
      id: 'final', title: 'Entregable final', instruction: 'Entrega el resultado', tool: 'draft', dependsOn: [], risks: [],
    }, [], undefined, { kind: 'step', final: true })
    await anthropic.run('Objetivo', {
      id: 'step', title: 'Análisis', instruction: 'Analiza', tool: 'research', dependsOn: [], risks: [],
    }, [], undefined, { kind: 'step' })
  } finally {
    console.log = originalLog
  }
  assert.deepEqual(anthropicRequests.map(request => request.data.max_tokens), [16_000, 16_000, 16_000])

  let geminiRequest: { data: Record<string, any> } | undefined
  const geminiAuth = {
    getClient: async () => ({
      request: async (options: { data: Record<string, any> }) => {
        geminiRequest = options
        return { data: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"ok":true,"reason":"Cumple"}' }] } }] } }
      },
    }),
  } as any
  await new Vertex('test', 'gemini-2.5-flash', 'global', geminiAuth)
    .verify('Objetivo', 'Entregable', { kind: 'review' })
  assert.equal(geminiRequest!.data.generationConfig.maxOutputTokens, 16_000)

  let openAiRequest: { data: Record<string, any> } | undefined
  const openAiAuth = {
    getClient: async () => ({
      request: async (options: { data: Record<string, any> }) => {
        openAiRequest = options
        return { data: { choices: [{ finish_reason: 'stop', message: { content: 'Entrega final' } }] } }
      },
    }),
  } as any
  await new OpenAIOnVertex({ project: 'test', model: 'gpt-oss', location: 'us-central1', auth: openAiAuth })
    .run('Objetivo', {
      id: 'final', title: 'Entregable final', instruction: 'Entrega el resultado', tool: 'draft', dependsOn: [], risks: [],
    }, [], undefined, { kind: 'step', final: true })
  assert.equal(openAiRequest!.data.max_tokens, 16_000)
})

test('el timeout de chat es amplio y ambos timeouts se pueden configurar por entorno', async () => {
  assert.equal(anthropicVertexTimeoutMs(false, {}), 180_000)
  assert.equal(anthropicVertexTimeoutMs(true, {}), 90_000)
  assert.equal(anthropicVertexTimeoutMs(false, { NEXO_ANTHROPIC_VERTEX_STEP_TIMEOUT_MS: '210000' }), 210_000)
  assert.equal(anthropicVertexTimeoutMs(true, { NEXO_ANTHROPIC_VERTEX_JSON_TIMEOUT_MS: '120000' }), 120_000)

  let timeout = 0
  const auth = {
    getClient: async () => ({
      request: async (options: { timeout: number }) => {
        timeout = options.timeout
        return { data: { content: [{ type: 'text', text: 'Corrección recibida.' }], stop_reason: 'end_turn' } }
      },
    }),
  } as any
  const response = await new AnthropicVertex({ project: 'test', model: 'claude-opus-5-5', auth })
    .reply('Prepara un brief', 'Añade un resumen ejecutivo.', [], { missionId: 'mission-chat', kind: 'step' })
  assert.equal(response, 'Corrección recibida.')
  assert.equal(timeout, 180_000)
})

test('genera un borrador interactivo por bloques completos sin interpretar el código del modelo', () => {
  const drafts: string[] = []
  const visible: string[] = []
  const output = conversationOutput(delta => visible.push(delta), () => visible.push('Lienzo'), html => drafts.push(html))
  const title = '{"title":"Portada"}'
  const detail = '{"type":"disclosure","title":"Detalles","body":"<script>alert(1)</script>"}'
  const diagram = '{"type":"diagram","title":"Reserva","nodes":["Inicio","Fin"]}'
  const prefix = 'CHAT\nPropuesta\nNEXO_PROTOTYPE\n'
  output.push(prefix.slice(0, -4))
  output.push(prefix.slice(-4) + title + '\n' + detail.slice(0, 10))
  assert.equal(drafts.length, 1)
  assert.match(drafts[0], /<h1>Portada<\/h1>/)
  assert.doesNotMatch(drafts[0], /<details>/)
  output.push(detail.slice(10) + '\n' + diagram)
  assert.equal(drafts.length, 2)
  assert.match(drafts[1], /<details><summary>Detalles<\/summary>/)
  assert.match(drafts[1], /&lt;script&gt;/)
  assert.match(drafts[1], /default-src 'none'/)
  assert.doesNotMatch(drafts[1], /<script>/)
  assert.deepEqual(visible, ['Propuesta', 'Lienzo'])
  assert.deepEqual(output.finish(prefix + [title, detail, diagram].join('\n')), {
    escalate: false, answer: 'Propuesta', artifact: { title: 'Portada', blocks: [JSON.parse(detail), JSON.parse(diagram)] },
  })
  assert.throws(() => output.finish(prefix + title + '\n{"type":"script"}'), { status: 502 })
})

test('Claude entrega deltas, pero un cierre sin resultado nunca se considera completo', async () => {
  const deltas: string[] = []
  const input = Readable.from(['{"type":"heartbeat"}\n{"type":"de', 'lta","text":"Hola"}\n'])
  await assert.rejects(readClaudeStream(input, text => deltas.push(text)), { status: 502 })
  assert.deepEqual(deltas, ['Hola'])
  assert.equal((await readClaudeStream(Readable.from(['{"type":"error","status":504}\n']))).status, 504)
})
