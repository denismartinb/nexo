import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { MemoryConnectionStore } from './connectors/connection-store.ts'
import { ConnectorService } from './connectors/connector-service.ts'
import { ConnectorEmailProvider } from './connectors/gmail-email-adapter.ts'
import { evaluateConnectorPolicy } from './connectors/manifest.ts'
import { ConnectorApprovalRequiredError } from './connectors/mcp-server.ts'
import { buildMimeMessage } from './connectors/providers/gmail.ts'
import { connectorReview } from './connectors/review-adapter.ts'
import { connectorSecretId, MemoryTokenStore, SecretManagerTokenStore } from './connectors/token-store.ts'
import { asUser } from './user-context.ts'
import { createServices } from './services.ts'

test('el repaso consulta solo al titular y usa el día local de Madrid al cambiar la hora', async () => {
  const calls: unknown[] = []
  const review = connectorReview({ async invokeTool(uid, tool, input) {
    calls.push({ uid, tool, input })
    return { provider: tool === 'gmail.search' ? 'gmail' : 'google_calendar', tool, risk: 'read', untrusted: true, data: { total: 2 } }
  } })
  assert.equal(await review.unreadMail('owner'), 2)
  assert.equal(await review.eventsToday('owner', Date.parse('2027-03-28T14:00:00Z')), 2)
  assert.deepEqual(calls, [
    { uid: 'owner', tool: 'gmail.search', input: { query: 'is:unread', maxResults: 25 } },
    { uid: 'owner', tool: 'calendar.list', input: { timeMin: '2027-03-27T23:00:00.000Z', timeMax: '2027-03-28T22:00:00.000Z', maxResults: 50 } },
  ])
})

test('el callback de conectores encola solo eventos de una conexión activa del titular', async () => {
  const config = loadConfig({ NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_AUTH_MODE: 'local' })
  const app = createApp(config, undefined, createServices(config, connectorReview))
  const server = app.listen(0, '127.0.0.1')
  try {
    if (!server.listening) await new Promise<void>(resolve => server.once('listening', resolve))
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    const post = (path: string, body: unknown) => fetch(base + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const created = await post('/v1/routines', { title: 'Correo nuevo', instruction: 'Resume el aviso de correo.', trigger: { kind: 'event', source: 'gmail' } })
    assert.equal(created.status, 201)
    const { id } = await created.json()
    const readRuns = async () => (await fetch(base + '/v1/routines/' + id + '/runs')).json()
    const path = '/internal/routines/connector-event'
    const event = { userId: 'local-owner', ruleId: id, source: 'gmail', eventId: 'mail-1', data: { messageId: 'opaque-id' } }
    assert.equal((await post(path, event)).status, 204)
    assert.equal((await readRuns()).length, 0)
    const { authUrl } = await (await post('/v1/connections/gmail/start', {})).json()
    assert.equal((await fetch(authUrl, { headers: { Accept: 'application/json' } })).status, 200)
    assert.equal((await post(path, { ...event, userId: 'otro' })).status, 204)
    assert.equal((await readRuns()).length, 0)
    assert.equal((await post(path, event)).status, 204)
    assert.equal((await post(path, event)).status, 204)
    const runs = await readRuns()
    assert.equal(runs.length, 1)
    assert.ok(runs[0].missionId)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})

test('política de conectores: leer y borrador permitidos; enviar/modificar exige aprobación incluso con contenido no fiable', () => {
  assert.equal(evaluateConnectorPolicy('gmail.search', { query: 'ana' }).decision, 'allow')
  assert.equal(evaluateConnectorPolicy('gmail.read', { messageId: 'm1' }).decision, 'allow')
  assert.equal(evaluateConnectorPolicy('gmail.draft', { to: 'ana@ejemplo.com', subject: 'Hola', body: 'Sí' }).decision, 'allow')
  assert.equal(evaluateConnectorPolicy('calendar.list', { timeMin: '2026-12-07T00:00:00Z', timeMax: '2026-12-07T23:59:59Z' }).decision, 'allow')
  assert.equal(evaluateConnectorPolicy('drive.search', { query: 'Q1' }).decision, 'allow')
  assert.equal(evaluateConnectorPolicy('drive.read', { fileId: 'f1' }).decision, 'allow')
  assert.equal(evaluateConnectorPolicy('slack.list_channels', {}).decision, 'allow')
  assert.equal(evaluateConnectorPolicy('slack.read_channel', { channelId: 'C01' }).decision, 'allow')

  for (const [tool, input] of [
    ['gmail.send', { to: 'ana@ejemplo.com', subject: 'Re: Reunión', body: 'Sí, confirmo.' }],
    ['gmail.label', { messageId: 'm1', addLabelIds: ['STARRED'] }],
    ['calendar.create', { summary: 'Revisión', start: '2026-12-07T10:00:00Z', end: '2026-12-07T11:00:00Z' }],
    ['calendar.update', { eventId: 'evt-1', summary: 'Actualizado' }],
    ['drive.create_doc', { title: 'Resumen', content: 'Texto' }],
    ['slack.send', { channelId: 'C01', text: 'Hola equipo' }],
  ] as const) {
    const evalDefault = evaluateConnectorPolicy(tool, { ...input })
    assert.equal(evalDefault.decision, 'ask', `${tool} debe pedir aprobación`)
    const evalUntrusted = evaluateConnectorPolicy(tool, { ...input }, { untrustedContent: true, autoApproveRule: true })
    assert.equal(evalUntrusted.decision, 'ask', `${tool} con contenido no fiable nunca se auto-aprueba`)
  }
})

test('Gmail MIME rechaza inyección de cabeceras y ConnectorEmailProvider simula si Gmail no está conectado', async () => {
  assert.throws(() => buildMimeMessage({ to: 'ana@ejemplo.com\r\nBcc: evil@ejemplo.com', subject: 'Hola', body: 'ok' }))
  assert.throws(() => buildMimeMessage({ to: 'ana@ejemplo.com', subject: 'Hola\r\nBcc: evil@ejemplo.com', body: 'ok' }))

  const service = new ConnectorService({
    connections: new MemoryConnectionStore(),
    tokens: new MemoryTokenStore(),
    allowDoubles: true,
  })
  const emailProvider = new ConnectorEmailProvider(service)
  const dry = await asUser({ uid: 'u1', email: 'u1@ejemplo.com' }, () =>
    emailProvider.send({ to: 'ana@ejemplo.com', subject: 'Aviso', body: 'Hola' }))
  assert.equal(dry, 'dry-run')

  const started = await service.startOAuth('u1', 'gmail', 'http://127.0.0.1:8080')
  await service.completeOAuth('u1', 'gmail', 'double-gmail', started.state)
  const sent = await asUser({ uid: 'u1', email: 'u1@ejemplo.com' }, () =>
    emailProvider.send({ to: 'ana@ejemplo.com', subject: 'Aviso', body: 'Hola' }))
  assert.equal(sent, 'sent')
})

test('flujo MCP completo con dobles: Calendar mañana, responder a Ana con aprobación editable, Drive y Slack', async () => {
  const fixedNow = Date.parse('2026-12-06T12:00:00Z')
  const service = new ConnectorService({
    connections: new MemoryConnectionStore(),
    tokens: new MemoryTokenStore(),
    allowDoubles: true,
    now: () => fixedNow,
  })
  const uid = 'user-a'
  for (const provider of ['gmail', 'google_calendar', 'google_drive', 'slack'] as const) {
    const started = await service.startOAuth(uid, provider, 'http://127.0.0.1:8080')
    await service.completeOAuth(uid, provider, `double-${provider}`, started.state)
  }

  // MCP initialize + tools/list
  const init = await service.mcp.handleJsonRpc(uid, { jsonrpc: '2.0', id: 1, method: 'initialize' })
  assert.equal((init.result as { protocolVersion: string }).protocolVersion, '2025-03-26')
  const listed = await service.mcp.handleJsonRpc(uid, { jsonrpc: '2.0', id: 2, method: 'tools/list' })
  const toolNames = (listed.result as { tools: { name: string }[] }).tools.map(t => t.name)
  assert.ok(toolNames.includes('gmail.search'))
  assert.ok(toolNames.includes('calendar.list'))
  assert.ok(toolNames.includes('drive.search'))
  assert.ok(toolNames.includes('slack.send'))

  // Aceptación 1: «¿Qué reuniones tengo mañana?»
  const calRes = await service.mcp.handleJsonRpc(uid, {
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'calendar.list', arguments: { timeMin: '2026-12-07T00:00:00Z', timeMax: '2026-12-07T23:59:59Z' } },
  })
  const calPayload = JSON.parse((calRes.result as { content: { text: string }[] }).content[0]!.text) as { events: { summary: string }[] }
  assert.equal(calPayload.events.length, 2)
  assert.match(calPayload.events[0]!.summary, /Ana/)

  // Aceptación 2: «Responde a Ana que sí» -> leer + borrador (allow) + enviar (ask)
  const search = await service.invokeTool(uid, 'gmail.search', { query: 'Ana' })
  const firstMsg = (search.data as { messages: { id: string; threadId: string }[] }).messages[0]!
  const read = await service.invokeTool(uid, 'gmail.read', { messageId: firstMsg.id })
  assert.match((read.data as { subject: string }).subject, /reunión/i)

  const draft = await service.invokeTool(uid, 'gmail.draft', {
    to: 'ana@equipo.ejemplo',
    subject: 'Re: Confirmación reunión de diseño mañana',
    body: 'Sí, confirmo que nos vemos mañana a las 10:00.',
    threadId: firstMsg.threadId,
  })
  assert.equal((draft.data as { status: string }).status, 'drafted')

  // Direct gmail.send without approval MUST fail with ConnectorApprovalRequiredError
  await assert.rejects(
    () => service.invokeTool(uid, 'gmail.send', {
      to: 'ana@equipo.ejemplo',
      subject: 'Re: Confirmación reunión de diseño mañana',
      body: 'Sí, confirmo.',
      threadId: firstMsg.threadId,
    }),
    ConnectorApprovalRequiredError,
  )

  // Request approval card, edit draft, and approve -> sends exact edited draft
  const approval = service.requestApproval(uid, 'gmail.send', {
    to: 'ana@equipo.ejemplo',
    subject: 'Re: Confirmación reunión de diseño mañana',
    body: 'Sí, confirmo.',
    threadId: firstMsg.threadId,
  })
  assert.equal(approval.state, 'pending')
  assert.match(approval.summary, /ana@equipo\.ejemplo/)
  const resolved = await service.resolveApproval(uid, approval.id, 'approve', {
    body: 'Sí, nos vemos mañana a las 10:00 en la sala Brisa.',
  })
  assert.equal(resolved.state, 'approved')
  assert.equal((resolved.result as { status: string }).status, 'sent')
  assert.equal((resolved.result as { body: string }).body, 'Sí, nos vemos mañana a las 10:00 en la sala Brisa.')

  // Drive & Slack read (allow) and write (ask -> reject does not execute)
  const drive = await service.invokeTool(uid, 'drive.search', { query: 'Presupuesto' })
  assert.equal((drive.data as { total: number }).total, 1)
  const slack = await service.invokeTool(uid, 'slack.list_channels', {})
  assert.equal((slack.data as { total: number }).total, 2)
  const slackApproval = service.requestApproval(uid, 'slack.send', { channelId: 'C01GENERAL', text: 'Hola equipo' })
  const rejected = await service.resolveApproval(uid, slackApproval.id, 'reject')
  assert.equal(rejected.state, 'rejected')
  assert.equal(rejected.result, undefined)
})

test('renovación automática de token OAuth cuando está caducado y almacenamiento en Secret Manager con prefijo nexo-agente-', async () => {
  let now = Date.parse('2026-12-06T12:00:00Z')
  const smCalls: { url: string; method?: string; data?: unknown }[] = []
  const uid = 'user-denis'
  const expectedSecretId = connectorSecretId(uid, 'google_calendar')
  const smStore = new Map<string, (string | null)[]>([[expectedSecretId, []]])

  const smRequester = {
    async request<T>(opts: { url: string; method?: string; data?: unknown }) {
      smCalls.push(opts)
      const createMatch = opts.url.match(/\/secrets\?secretId=([^&]+)/)
      if (opts.method === 'POST' && createMatch) {
        throw Object.assign(new Error('No hay permiso de creación en el proyecto'), { status: 403 })
      }
      const addMatch = opts.url.match(/\/secrets\/([^/:]+):addVersion/)
      if (opts.method === 'POST' && addMatch) {
        const id = addMatch[1]!
        if (!smStore.has(id)) throw Object.assign(new Error('not found'), { status: 404 })
        const payload = (opts.data as { payload: { data: string } }).payload.data
        smStore.get(id)!.push(payload)
        return { data: {} as T }
      }
      const accessMatch = opts.url.match(/\/secrets\/([^/]+)\/versions\/latest:access/)
      if (accessMatch) {
        const id = accessMatch[1]!
        const latest = smStore.get(id)?.at(-1)
        if (latest === undefined) throw Object.assign(new Error('not found'), { status: 404 })
        if (latest === null) throw { response: { status: 400, data: { error: { status: 'FAILED_PRECONDITION' } } } }
        return { data: { payload: { data: latest } } as T }
      }
      const listMatch = opts.url.match(/\/secrets\/([^/]+)\/versions\?/)
      if (listMatch) {
        const id = listMatch[1]!
        const entries = smStore.get(id)!
        const start = Number(new URL(opts.url).searchParams.get('pageToken') ?? '0')
        const versions = entries.slice(start, start + 1).map((payload, index) => ({
          name: `projects/70678129241/secrets/${id}/versions/${start + index + 1}`, state: payload === null ? 'DESTROYED' : 'ENABLED',
        }))
        return { data: { versions, ...(start + 1 < entries.length ? { nextPageToken: String(start + 1) } : {}) } as T }
      }
      const destroyMatch = opts.url.match(/\/secrets\/([^/]+)\/versions\/(\d+):destroy$/)
      if (opts.method === 'POST' && destroyMatch) {
        smStore.get(destroyMatch[1]!)![Number(destroyMatch[2]) - 1] = null
        return { data: {} as T }
      }
      throw new Error(`Unexpected SM URL: ${opts.url}`)
    },
  }

  const tokenStore = new SecretManagerTokenStore('mov-dev19', smRequester)
  const connStore = new MemoryConnectionStore()

  let refreshCalls = 0
  const fakeFetch: typeof fetch = async (input) => {
    const url = String(input)
    if (url === 'https://oauth2.googleapis.com/token') {
      refreshCalls++
      if (refreshCalls === 1) {
        return new Response(JSON.stringify({
          access_token: 'ya29.initial-secret-token',
          refresh_token: '1//refresh-secret-token',
          expires_in: 120,
          scope: 'https://www.googleapis.com/auth/calendar.readonly',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({
        access_token: 'ya29.refreshed-secret-token',
        expires_in: 3600,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url === 'https://www.googleapis.com/oauth2/v2/userinfo') {
      return new Response(JSON.stringify({ email: 'denis@ejemplo.com' }), { status: 200 })
    }
    if (url.startsWith('https://www.googleapis.com/calendar/v3/calendars/primary/events')) {
      return new Response(JSON.stringify({
        items: [{ id: 'evt-live-1', summary: 'Reunión real', start: { dateTime: '2026-12-07T09:00:00Z' }, end: { dateTime: '2026-12-07T10:00:00Z' } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response('{}', { status: 200 })
  }

  const service = new ConnectorService({
    connections: connStore,
    tokens: tokenStore,
    oauth: { google: { clientId: 'cid', clientSecret: 'csecret' } },
    fetchFn: fakeFetch,
    now: () => now,
  })

  const started = await service.startOAuth(uid, 'google_calendar', 'https://nexo.ejemplo.com')
  assert.match(started.authUrl, /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth/)
  const saved = await service.completeOAuth(uid, 'google_calendar', 'auth-code-123', started.state)

  // Secret Manager received nexo-agente-conn-* secret; Firestore record has ONLY secretRef, NO tokens
  assert.ok(expectedSecretId.startsWith('nexo-agente-conn-'))
  assert.ok(smStore.has(expectedSecretId))
  assert.equal(saved.secretRef, `projects/mov-dev19/secrets/${expectedSecretId}`)
  const serializedRecord = JSON.stringify(saved)
  assert.ok(!serializedRecord.includes('ya29.'))
  assert.ok(!serializedRecord.includes('refresh-secret-token'))

  // Advance clock past expiry so automatic refresh triggers
  now += 100_000
  const cal = await service.invokeTool(uid, 'calendar.list', { timeMin: '2026-12-07T00:00:00Z', timeMax: '2026-12-07T23:59:59Z' })
  assert.equal(refreshCalls, 2)
  assert.equal((cal.data as { events: { summary: string }[] }).events[0]!.summary, 'Reunión real')

  await service.disconnect(uid, 'google_calendar')
  assert.deepEqual(smStore.get(expectedSecretId), [null, null])
  assert.equal(await tokenStore.load(uid, 'google_calendar'), undefined)
  const reconnected = await service.startOAuth(uid, 'google_calendar', 'https://nexo.ejemplo.com')
  assert.equal((await service.completeOAuth(uid, 'google_calendar', 'auth-code-456', reconnected.state)).secretRef, saved.secretRef)
  assert.ok(await tokenStore.load(uid, 'google_calendar'))
  await assert.rejects(tokenStore.save(uid, 'gmail', { accessToken: 'not-provisioned' }), { status: 404 })
  assert.ok(!smCalls.some(c => c.url.includes('/secrets?') || c.method === 'DELETE'))
})

test('seguridad HTTP: /v1/connections exige sesión, aisla usuarios y nunca filtra tokens', async () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    NEXO_STORE: 'memory',
    NEXO_MODEL: 'scripted',
    NEXO_AUTH_MODE: 'iap',
    NEXO_OWNER_IAP_AUDIENCE: '/projects/1/apps/nexo',
    NEXO_ALLOWED_EMAILS: 'alice@ejemplo.com,bob@ejemplo.com',
  })
  const app = createApp(config)
  // Replace owner verification via real IAP header test: start local server with local mode for positive path
  const iapServer = createServer(app)
  await new Promise<void>(resolve => iapServer.listen(0, '127.0.0.1', resolve))
  const iapBase = `http://127.0.0.1:${(iapServer.address() as AddressInfo).port}`

  try {
    // No session -> 403 on all /v1/connections endpoints
    for (const [method, path] of [
      ['GET', '/v1/connections'],
      ['POST', '/v1/connections/gmail/start'],
      ['GET', '/v1/connections/gmail/callback?code=x&state=y'],
      ['DELETE', '/v1/connections/gmail'],
      ['POST', '/v1/connections/mcp'],
    ] as const) {
      const res = await fetch(iapBase + path, {
        method,
        ...(method === 'POST' ? { headers: { 'Content-Type': 'application/json' }, body: '{}' } : {}),
      })
      assert.equal(res.status, 403, `${method} ${path} debe rechazar sin sesión`)
    }
  } finally {
    await new Promise<void>(resolve => iapServer.close(() => resolve()))
  }

  // Cross-user isolation directly on ConnectorService (OAuth state, catalog, approvals, disconnect)
  const service = new ConnectorService({
    connections: new MemoryConnectionStore(),
    tokens: new MemoryTokenStore(),
    allowDoubles: true,
  })
  const startedA = await service.startOAuth('user-a', 'gmail', 'http://127.0.0.1:8080')
  // User B cannot consume User A's OAuth state (CSRF protection)
  await assert.rejects(() => service.completeOAuth('user-b', 'gmail', 'double-gmail', startedA.state))
  await service.completeOAuth('user-a', 'gmail', 'double-gmail', startedA.state)

  const catA = await service.catalog('user-a')
  const catB = await service.catalog('user-b')
  assert.equal(catA.find(c => c.provider === 'gmail')?.status, 'connected')
  assert.equal(catB.find(c => c.provider === 'gmail')?.status, 'disconnected')
  // No token ever appears in catalog response
  assert.ok(!JSON.stringify(catA).includes('double-access-'))
  assert.ok(!JSON.stringify(catA).includes('double-refresh-'))

  // User B cannot resolve User A's approval
  const appA = service.requestApproval('user-a', 'gmail.send', { to: 'ana@equipo.ejemplo', subject: 'Hola', body: 'Sí' })
  await assert.rejects(() => service.resolveApproval('user-b', appA.id, 'approve'))
})
