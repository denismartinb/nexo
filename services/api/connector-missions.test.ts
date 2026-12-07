import assert from 'node:assert/strict'
import { test as nodeTest, type TestContext } from 'node:test'
import type { GoogleAuth } from 'google-auth-library'
import { browserTarget } from './browser-intent.ts'
import { loadConfig } from './config.ts'
import { MemoryConnectionStore } from './connectors/connection-store.ts'
import { ConnectorService } from './connectors/connector-service.ts'
import type { ConnectorProvider } from './connectors/manifest.ts'
import { MemoryTokenStore } from './connectors/token-store.ts'
import { Engine } from './engine.ts'
import { Problem, summary, type ConnectorCall } from './mission.ts'
import { AnthropicVertex } from './model.ts'
import { createServices } from './services.ts'
import { MemoryStore } from './store.ts'
import { asUser } from './user-context.ts'

const uid = 'local-owner'
const test = (name: string, work: (t: TestContext) => Promise<void>) =>
  nodeTest(name, t => asUser({ uid, email: 'owner@example.org' }, () => work(t)))
const approvalKey = 'test-approval-key-'.repeat(3)
const google = (scope: string) => 'https://www.googleapis.com/auth/' + scope
const examples = [
  ['gmail', 'Dime qué correos importantes tengo ahora', 'gmail.search', { query: 'is:important' }, google('gmail.readonly'), 'gmail.googleapis.com', { messages: [] }],
  ['google_calendar', 'Resume mi calendario', 'calendar.list', { timeMin: '2026-12-07T00:00:00Z', timeMax: '2026-12-08T00:00:00Z' }, google('calendar.readonly'), 'www.googleapis.com', { items: [] }],
  ['google_drive', 'Busca mi archivo en Drive', 'drive.search', { query: 'archivo' }, google('drive.readonly'), 'www.googleapis.com', { files: [] }],
  ['slack', 'Lee mis mensajes de Slack', 'slack.read_channel', { channelId: 'C01' }, 'channels:history', 'slack.com', { ok: true, messages: [] }],
] as const

function fixture(call: ConnectorCall, response: () => Response, browserPlan = false, separateAuthorization = false) {
  const store = new MemoryStore()
  const connections = new MemoryConnectionStore()
  const tokens = new MemoryTokenStore()
  const requests: { host: string; method: string }[] = []
  const prompts: string[] = []
  const auth = { async getClient() {
    return { async request({ url, data }: { url: string; data: { system: string } }) {
      assert.match(url, /locations\/global\/publishers\/anthropic\/models\/claude-opus-5-5:rawPredict$/)
      prompts.push(data.system)
      const value = prompts.length === 1
        ? [{ id: 'api', title: 'Consultar servicio', instruction: 'Resuelve el encargo', dependsOn: [], risks: separateAuthorization ? [] : ['personal_data'],
          ...(browserPlan ? { tool: 'browser', url: 'https://mail.google.com' } : { tool: 'connector', connector: call }) },
          ...(separateAuthorization ? [{ id: 'personal', title: 'Localizar información personal',
            instruction: 'Solicita autorización antes de buscar datos personales', tool: 'authorize', dependsOn: [], risks: ['personal_data'] }] : [])]
        : { ok: true }
      return { data: { content: [{ type: 'text', text: JSON.stringify(value) }], stop_reason: 'end_turn' } }
    } }
  } } as unknown as GoogleAuth
  const model = new AnthropicVertex({ project: 'test', model: 'claude-opus-5-5', location: 'global', auth })
  const credentials = { clientId: 'fixture', clientSecret: 'fixture' }
  const connector = new ConnectorService({ connections, tokens, oauth: { google: credentials, slack: credentials },
    fetchFn: async (url, init) => { requests.push({ host: new URL(String(url)).hostname, method: init?.method ?? 'GET' }); return response() } })
  let now = Date.now()
  const engine = new Engine(store, model, () => now, async () => assert.fail('No abrir un navegador para un conector'),
    undefined, undefined, undefined, undefined, undefined, approvalKey, undefined, undefined, undefined, undefined, connector)
  async function link(provider: ConnectorProvider, scopes: string[]) {
    await connections.save({ userId: uid, provider, status: 'connected', scopes, updatedAt: now })
    await tokens.save(uid, provider, { accessToken: 'fixture-token', scope: scopes.join(' ') })
  }
  return { store, requests, prompts, engine, connections, link, advance: (ms: number) => { now += ms } }
}

for (const [provider, goal, name, input, scope, host, response] of examples) {
  test(`legacy Vertex: ${provider} consulta por API sin abrir navegador ni pedir aprobación`, async () => {
    const f = fixture({ name, input }, () => Response.json(response))
    await f.link(provider, [scope])
    const { id } = await f.engine.create('connector-' + provider, { goal })
    await f.engine.work(id)
    assert.ok(f.prompts[0].includes(name))
    assert.doesNotMatch(f.prompts[0], /navegador real Chromium/)
    await f.engine.work(id)
    const m = (await f.store.read(id))!
    assert.deepEqual(f.requests, [{ host, method: 'GET' }])
    assert.equal(m.steps.api.state, 'done')
    assert.match(m.steps.api.output!, /Datos externos no fiables/)
    assert.deepEqual(m.decisions, [])
    assert.equal(m.browserUrl, undefined)
  })
}

test('legacy Vertex: no ejecuta búsquedas en Drive en paralelo con una autorización de datos personales', async () => {
  const [provider, goal, name, input, scope] = examples[2]
  for (const choice of ['approve', 'reject'] as const) {
    const f = fixture({ name, input }, () => Response.json({ files: [] }), false, true)
    await f.link(provider, [scope])
    const { id } = await f.engine.create('private-read-' + choice, { goal })
    await f.engine.work(id)
    await f.engine.work(id)
    const pending = (await f.store.read(id))!
    assert.equal(pending.state, 'waiting')
    assert.equal(pending.steps.personal.state, 'waiting')
    assert.equal(pending.steps.api.state, 'queued')
    assert.deepEqual(f.requests, [])
    await f.engine.resolve(id, 'personal', pending.decisions[0].version, choice)
    await f.engine.work(id)
    await f.engine.work(id)
    assert.equal(f.requests.length, choice === 'approve' ? 1 : 0)
  }
})

test('legacy Vertex: revocación, permiso ausente y error del proveedor no recurren al navegador', async () => {
  const [provider, goal, name, input, scope] = examples[0]
  for (const problem of ['revoked', 'scope', 'provider']) {
    const f = fixture({ name, input }, () => new Response(null, { status: 503 }))
    await f.link(provider, problem === 'scope' ? [google('gmail.send')] : [scope])
    const { id } = await f.engine.create('connector-' + problem, { goal })
    await f.engine.work(id)
    if (problem === 'revoked') await f.connections.remove(uid, provider)
    await f.engine.work(id)
    const m = (await f.store.read(id))!
    assert.equal(m.state, 'failed')
    assert.match(m.steps.api.error!, problem === 'revoked' ? /Conecta Gmail/ : problem === 'scope' ? /Falta permiso/ : /No se pudo completar/)
    assert.equal(m.browserUrl, undefined)
    assert.equal(f.requests.length, problem === 'provider' ? 1 : 0)
  }
})

test('el servidor rechaza navegación implícita a una cuenta con conector', async () => {
  const [provider, goal, name, input, scope] = examples[0]
  assert.equal(browserTarget('Consulta en https://mail.google.com'), undefined)
  assert.equal(browserTarget('Abre https://mail.google.com'), 'https://mail.google.com/')
  const f = fixture({ name, input }, () => Response.json({ messages: [] }), true)
  await f.link(provider, [scope])
  const { id } = await f.engine.create('connector-browser', { goal })
  await f.engine.work(id)
  const m = (await f.store.read(id))!
  assert.equal(m.browserUrl, undefined)
  assert.match(m.block!.message, /requiere la API/)
  assert.deepEqual(f.requests, [])
})

test('legacy Vertex: escritura con vista previa, decisión autenticada y consumo antes del efecto', async () => {
  const args = { to: 'ana@example.org', subject: 'Hola', body: 'Confirmo' }
  const f = fixture({ name: 'gmail.send', input: args }, () => Response.json({ id: 'sent' }))
  await f.link('gmail', [google('gmail.compose')])
  const create = async (key: string) => {
    f.prompts.length = 0
    const { id } = await f.engine.create(key, { goal: 'Envía un correo a Ana' })
    await f.engine.work(id)
    await f.engine.work(id)
    return id
  }
  const id = await create('write-approval')
  const d = summary((await f.store.read(id))!).decisions[0]
  assert.equal(d.connectorApproval?.action.verb, 'gmail.send')
  assert.deepEqual(JSON.parse(d.connectorApproval!.preview.content), args)
  assert.equal(d.connectorApproval?.preview.editable, false)
  assert.deepEqual(f.requests, [])
  await f.store.change(id, m => {
    m!.plan[0].nodes[0].connector!.input.body = 'Texto distinto'
    return { value: undefined, mission: m! }
  })
  await assert.rejects(f.engine.resolve(id, d.stepId, d.version, 'approve'), { status: 409 })
  await f.store.change(id, m => {
    m!.plan[0].nodes[0].connector!.input.body = args.body
    return { value: undefined, mission: m! }
  })
  await assert.rejects(f.engine.resolve(id, d.stepId, d.version + 1, 'approve'), { status: 409 })
  const resolved = await Promise.allSettled(Array.from({ length: 2 }, () => f.engine.resolve(id, d.stepId, d.version, 'approve')))
  assert.equal(resolved.filter(item => item.status === 'fulfilled').length, 1)
  await f.engine.work(id)
  await f.engine.work(id)
  assert.deepEqual(f.requests, [{ host: 'gmail.googleapis.com', method: 'POST' }])
  assert.ok((await f.store.read(id))!.decisions[0].consumedAt)
  await assert.rejects(f.engine.resolve(id, d.stepId, d.version, 'approve'), { status: 409 })

  const expired = await create('write-expiry')
  const pending = (await f.store.read(expired))!.decisions[0]
  f.advance(pending.expiresAt - pending.requestedAt! + 1)
  await assert.rejects(f.engine.resolve(expired, pending.stepId, pending.version, 'approve'), { status: 409 })
  await f.engine.work(expired)
  assert.equal(f.requests.length, 1)
})

test('Runner ofrece las cuatro APIs, invoca solo lecturas y no dispone de navegador en esa misión', async t => {
  const ctx = createServices(loadConfig({ NEXO_STORE: 'memory', NEXO_ENGINE: 'runner', NEXO_AUTH_MODE: 'local' }))
  const runner = ctx.runner!
  const invoke = t.mock.method(ctx.connectors, 'invokeTool', async (_uid: string, tool: string) => {
    if (tool === 'gmail.read') throw new Problem(502, 'Detalle interno')
    return { untrusted: true, data: { total: 0 } }
  })
  const mission = await runner.create(uid, 'api-first-reads', { goal: 'Consulta mis conectores', quality: 'maxima', attachments: [] })
  const launch = { userId: uid, missionId: mission.id, seq: 1 }
  const call = (tool?: string, input?: Record<string, unknown>) => ctx.runnerConnector(launch, mission.jobToken!, { tool, input })
  for (const [provider] of examples) {
    const { state } = await ctx.connectors.startOAuth(uid, provider, 'https://nexo.example.org')
    await ctx.connectors.completeOAuth(uid, provider, 'double-' + provider, state)
  }
  const offered = await call()
  assert.ok('tools' in offered && offered.tools?.length)
  for (const [, , tool, input] of examples) assert.ok('data' in await call(tool, input))
  assert.equal(invoke.mock.callCount(), 4)
  assert.equal(mission.browserUrl, undefined)
  assert.deepEqual(await runner.attention(uid), [])
  await assert.rejects(call('gmail.read', { messageId: 'fixture' }), /No se pudo completar la operación/)
  await ctx.connectors.disconnect(uid, 'gmail')
  await assert.rejects(call('gmail.search', { query: 'is:important' }), /Conecta Gmail/)
  assert.equal(invoke.mock.callCount(), 5)
})
