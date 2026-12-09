import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import { ALL_MODELS, MODELS, pickModel, profileMission, type ModelId } from '../../packages/contracts/src/router.ts'
import { ModelAvailability, classify, parseModelList } from './model-availability.ts'
import { findVertexModel, type ProbeCall } from './model-catalog.ts'

const call = (status: number, valid = status === 200): ProbeCall => ({ status, valid, latencyMs: 5, effort: 'low', usage: { input: 20, output: 3 } })
// dev19 el 7-dic-2026: Fable sin cuota, Sonnet sin activar, el resto responde.
const dev19 = (m: ModelId) => m === 'claude-fable-5-2' ? call(429) : m === 'claude-sonnet-5-5' ? call(404) : call(200)

test('P04: clasifica la sonda y cada modelo del contrato tiene su configuración de Vertex', () => {
  assert.equal(classify(call(200)), 'ok')
  assert.equal(classify(call(200, false)), 'error')
  assert.equal(classify(call(429)), 'quota')
  assert.equal(classify(call(404)), 'off')
  assert.equal(classify(call(503)), 'error')
  for (const m of ALL_MODELS) assert.ok(findVertexModel(m), m)
  for (const m of ['gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen']) assert.equal(findVertexModel(m)!.location, 'global')
  assert.deepEqual(parseModelList(' claude-opus-5-5 ,claude-haiku-5-5'), ['claude-opus-5-5', 'claude-haiku-5-5'])
  assert.throws(() => parseModelList('gpt-9'))
})

test('P04: publica lo que responde, registra cada sonda con coste y mejora sola al activar un modelo', async () => {
  let t = 0, probes = 0
  const logs: Record<string, any>[] = []
  let probe = dev19
  const a = new ModelAvailability({ probe: async m => { probes++; return probe(m) }, ttlMs: 1000, now: () => t, log: l => logs.push(l) })
  const first = await a.snapshot()
  assert.equal(first.source, 'probe')
  assert.deepEqual([...first.available].sort(), ALL_MODELS.filter(m => !['claude-fable-5-2', 'claude-sonnet-5-5'].includes(m)).sort())
  assert.equal(first.models.find(m => m.model === 'claude-fable-5-2')!.state, 'quota')
  assert.equal(first.models.find(m => m.model === 'claude-sonnet-5-5')!.state, 'off')
  const calls = logs.filter(l => l.event === 'model.call')
  assert.equal(calls.length, ALL_MODELS.length)
  assert.ok(calls.every(l => l.thread === 'sonda' && l.effort && l.costCents >= 0))
  assert.ok(calls.find(l => l.model === 'claude-opus-5-5')!.costCents > 0)
  // Dentro del TTL no se vuelve a sondear.
  await a.available(); assert.equal(probes, ALL_MODELS.length)
  // Se activa Sonnet: al caducar, devuelve lo último y refresca aparte; la siguiente lectura ya lo incluye.
  probe = m => m === 'claude-fable-5-2' ? call(429) : call(200)
  t = 1500
  assert.ok(!(await a.available()).includes('claude-sonnet-5-5'))
  await a.refresh()
  assert.ok((await a.available()).includes('claude-sonnet-5-5'))
  // Fallo transitorio: Opus conserva su último estado; un 404 sí lo quita.
  probe = m => m === 'claude-opus-5-5' ? call(503) : call(200)
  await a.refresh()
  assert.ok((await a.available()).includes('claude-opus-5-5'))
  probe = m => m === 'claude-opus-5-5' ? call(404) : call(200)
  await a.refresh()
  assert.ok(!(await a.available()).includes('claude-opus-5-5'))
})

test('P04: el enrutador solo elige entre lo disponible (sin Fable ni Sonnet en dev19)', async () => {
  const available = await new ModelAvailability({ probe: async m => dev19(m), log: () => {} }).available()
  const profile = profileMission('Desarrolla una webapp que permita almacenar gastos personales, clasificarlos y enviar alertas por email')
  const kinds = ['plan', 'code', 'design', 'research', 'write', 'route', 'verify'] as const
  for (const kind of kinds) {
    const choice = pickModel({ id: kind, kind, title: kind, stakes: 'high' }, { profile, available })
    assert.ok(available.includes(choice.model), `${kind} → ${choice.model}`)
  }
})

test('Prueba en dev19: un modelo que no responde no retiene la primera lectura; sale la tabla y la sonda sigue', async () => {
  let release!: () => void
  const slow = new Promise<void>(resolve => { release = resolve })
  const a = new ModelAvailability({ firstWaitMs: 20, log: () => {}, probe: async m => { if (m === 'gemini-4-carbon') await slow; return dev19(m) } })
  const started = Date.now()
  const first = await a.snapshot()
  assert.ok(Date.now() - started < 1000)
  assert.equal(first.source, 'static')
  assert.ok(first.available.includes('claude-opus-5-5'))
  release(); await a.refresh()
  assert.equal((await a.snapshot()).source, 'probe')
})

test('P04: lista fija por entorno, tabla del contrato en local y rutas solo para el dueño', async () => {
  assert.deepEqual(await new ModelAvailability({ fixed: ['claude-opus-5-5'] }).available(), ['claude-opus-5-5'])
  const local = await new ModelAvailability({}).snapshot()
  assert.equal(local.source, 'static')
  assert.deepEqual(local.available, ALL_MODELS.filter(m => MODELS[m].dev19 === 'ok'))
  const { registerModels } = await import('./routes/models.ts')
  for (const [localAccess, expected] of [[true, 200], [false, 403]] as const) {
    const app = express()
    registerModels(app, { localAccess, modelAvailability: new ModelAvailability({}), modelCatalog: {} as any, requireOwner: async () => {} } as any)
    app.use((error: any, _req: any, res: any, _next: any) => res.status(error.status ?? 500).json({}))
    const server = app.listen(0)
    const port = (server.address() as { port: number }).port
    const res = await fetch(`http://127.0.0.1:${port}/v1/models/available`)
    assert.equal(res.status, expected)
    if (expected === 200) assert.equal((await res.json()).source, 'static')
    assert.equal((await fetch(`http://127.0.0.1:${port}/v1/models/probe`, { method: 'POST' })).status, expected)
    server.close()
  }
})

test('P06: la política del broker sale de la bandera del usuario y de los modelos disponibles (Gemini incluido, para la segunda opinión)', async () => {
  const { brokerPolicy } = await import('./routes/runner.ts')
  const { Flags, MemoryFlagBackend } = await import('./flags.ts')
  const flags = new Flags(new MemoryFlagBackend(), {}, undefined, () => {})
  const availability = new ModelAvailability({ probe: async m => dev19(m), log: () => {} })
  assert.deepEqual(await brokerPolicy(flags, availability, 'u1'), { mode: 'off', allowed: [] })
  await flags.set('broker.multi', 'shadow', { userId: 'u1' })
  const shadow = await brokerPolicy(flags, availability, 'u1')
  assert.equal(shadow.mode, 'shadow')
  assert.ok(shadow.allowed.includes('claude-opus-5-5') && shadow.allowed.includes('claude-haiku-5-5') && shadow.allowed.includes('gemini-4-carbon'))
  assert.ok(!shadow.allowed.includes('claude-fable-5-2') && !shadow.allowed.includes('claude-sonnet-5-5'))
  assert.equal((await brokerPolicy(flags, availability, 'otro')).mode, 'off')
})

test('P09: la lectura con JavaScript respeta web.render: apagada no abre nada, en sombra lee sin devolver, encendida devuelve', async () => {
  const { runnerRead } = await import('./routes/runner.ts')
  const { Flags, MemoryFlagBackend } = await import('./flags.ts')
  const shadows: any[] = []
  const flags = new Flags(new MemoryFlagBackend(), {}, undefined, r => shadows.push(r))
  const reads: string[] = []
  const page = { url: 'https://hoteles.example/lista', status: 200, title: 'Hoteles', text: 'Hotel Catedral: 84 €', requests: { sent: 2, blocked: 3 } }
  const browser = { legacyAvailable: true, read: async (url: string) => { reads.push(url); return page } }
  assert.deepEqual(await runnerRead(flags, browser, 'u1', 'https://hoteles.example/'), { mode: 'off' })
  assert.deepEqual(reads, [])
  await flags.set('web.render', 'shadow', { userId: 'u1' })
  assert.deepEqual(await runnerRead(flags, browser, 'u1', 'https://hoteles.example/'), { mode: 'shadow' })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(reads, ['https://hoteles.example/'])
  // La sombra registra un resumen, nunca el texto de la página.
  assert.deepEqual(shadows[0].result, { host: 'hoteles.example', chars: 20, status: 200, requests: { sent: 2, blocked: 3 } })
  await flags.set('web.render', 'on', { userId: 'u1' })
  assert.deepEqual(await runnerRead(flags, browser, 'u1', 'https://hoteles.example/'), { mode: 'on', page })
  // Sin navegador configurado, como apagada.
  assert.deepEqual(await runnerRead(flags, { ...browser, legacyAvailable: false }, 'u1', 'https://hoteles.example/'), { mode: 'off' })
})
