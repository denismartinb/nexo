import assert from 'node:assert/strict'
import { createDecipheriv, createPublicKey, diffieHellman, generateKeyPairSync, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import WebSocket from 'ws'
import { GoogleAuth } from 'google-auth-library'
import { createApp } from './app.ts'
import { signBrowserDelegation } from './browser-delegation.ts'
import { BrowserWaiting, operateFull, type FullBrowserView } from './browser.ts'
import { loadConfig } from './config.ts'
import { Problem } from './mission.ts'
import { registerBrowserSocket } from './routes/browser.ts'
import { createServices } from './services.ts'
import { verifyRunnerApproval } from './approval-signature.ts'
import type { RunnerApproval } from './runner-approvals.ts'
import { loginBrowserIntent } from './browser-login-intent.ts'

test('FULL pide el ID token con la audiencia configurada sin cambiar la audiencia por defecto', async t => {
  const audiences: string[] = []
  const stop = new Error('Fin de la prueba antes de usar la red')
  t.mock.method(GoogleAuth.prototype, 'getIdTokenClient', async (audience: string) => {
    audiences.push(audience)
    throw stop
  })
  for (const audience of [undefined, 'nexo-agente-browser-worker-aprob']) {
    const { browser } = createServices(loadConfig({ NEXO_ENTRYPOINT: 'callbacks', NEXO_STORE: 'memory',
      NEXO_BROWSER_FULL_URL: 'https://browser.example', NEXO_BROWSER_FULL_AUDIENCE: audience }))
    await assert.rejects(browser.operation('a'.repeat(64), 'status'), stop)
  }
  assert.deepEqual(audiences, ['nexo-agente-browser-worker', 'nexo-agente-browser-worker-aprob'])
})

async function start(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port
}

test('al completar el Runner, solo el titular puede seguir operando o cerrar FULL', async t => {
  const url = 'https://example.com/secure', destination = 'https://example.com/login', approvalId = randomUUID()
  let revision = 1, phase = 'agent'
  let pending = true, currentUrl = url
  const actions: string[] = []
  const phases: Record<string, string> = { take: 'approval', input: 'manual', decision: 'manual', close: 'finished' }
  const worker = createServer(async (req, res) => {
    const [, , id, endpoint] = req.url!.split('/')
    if (endpoint === 'agent') assert.fail('El cierre del agente no debe llegar a FULL.')
    if (endpoint === 'control') {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk)
      const { action } = JSON.parse(Buffer.concat(chunks).toString())
      assert.equal(action.revision, revision++)
      actions.push(action.kind)
      if (action.kind === 'decision') {
        assert.deepEqual(action, { revision: 2, kind: 'decision', id: approvalId, choice: 'approve' })
        pending = false
        currentUrl = destination
      }
      phase = phases[action.kind]!
    }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ id, revision, phase, frameSequence: 1, width: 960, height: 600, url: currentUrl, title: '',
      expiresAt: Date.now() + 60_000, ...(pending && phase === 'approval' ? {
        manualControl: true, approval: { id: approvalId, target: url, label: 'Abrir enlace', fields: [] },
      } : {}) }))
  })
  const workerUrl = await start(worker)
  t.after(() => { worker.closeAllConnections(); worker.close() })
  const config = { ...loadConfig({ NODE_ENV: 'test', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENGINE: 'runner',
    NEXO_LOCAL_OWNER: '1', NEXO_BROWSER_FULL_URL: workerUrl }), localMode: false }
  const context = createServices(config)
  const api = createServer(createApp(config, undefined, context))
  registerBrowserSocket(api, context)
  const base = await start(api)
  t.after(() => { api.closeAllConnections(); api.close() })
  const post = (path: string, body: object, headers = {}) => fetch(base + path, { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
  const created = await post('/v1/missions', { goal: 'Abre el navegador', browserUrl: url },
    { 'Idempotency-Key': 'runner-full-after-completion' })
  assert.equal(created.status, 202)
  const { id } = await created.json()
  const runner = context.runner!
  const launch = { userId: 'local-owner', missionId: id, seq: 1 }
  const stored = (await runner.read(launch.userId, id))!
  const proposed = await post('/internal/runner/browser', { launch, payload: {
    revision: 1, action: { kind: 'close', summary: 'He terminado.' },
  } }, { 'X-Nexo-Runner-Token': stored.jobToken! })
  assert.equal(proposed.status, 200)
  assert.equal((await proposed.json()).actionApplied, false)
  assert.equal(phase, 'agent')
  await runner.checkpoint(launch, stored.jobToken!, { checkpointId: 'complete-browser', events: [
    { type: 'mission.completed', summary: 'He terminado.', artifactIds: [] },
  ] })
  const path = '/v1/missions/' + id + '/browser'
  const takeover = await post(path + '/takeover', { revision: 1 })
  assert.equal(takeover.status, 200)
  assert.equal((await takeover.json()).phase, 'approval')
  const approved = await post(path + '/control', { revision: 2, kind: 'decision', id: approvalId, choice: 'approve' })
  assert.equal(approved.status, 200)
  const frame = await approved.json()
  assert.equal(frame.phase, 'manual')
  assert.equal(frame.url, destination)
  const duplicate = await post(path + '/control', { revision: 2, kind: 'decision', id: approvalId, choice: 'approve' })
  assert.equal(duplicate.status, 409)
  const socket = new WebSocket(base.replace('http:', 'ws:') + path + '/socket', { origin: base })
  t.after(() => socket.terminate())
  await once(socket, 'open')
  socket.send(JSON.stringify({ revision: 3, input: { event: 'click', x: 10, y: 10 } }))
  const [message] = await once(socket, 'message')
  assert.equal(JSON.parse(message.toString()).frame.phase, 'manual')
  assert.equal(JSON.parse(message.toString()).frame.approval, undefined)
  const closed = await post(path + '/control', { revision: 4, kind: 'close' })
  assert.equal(closed.status, 200)
  assert.equal((await closed.json()).phase, 'finished')
  assert.deepEqual(actions, ['take', 'decision', 'input', 'close'])
  assert.equal((await runner.read(launch.userId, id))?.state, 'completed')
})

test('un clic manual con respuesta perdida se reconcilia sin reenviarlo y el lienzo no espera el archivo', async t => {
  const archive = Promise.withResolvers<void>()
  const url = 'https://example.com/', reference = 'gs://fixture/frames/login.jpg'
  let clicks = 0, statusChecks = 0, ready = false, rendered = false, addressOpens = 0
  const worker = createServer(async (req, res) => {
    const [, , id, endpoint] = req.url!.split('/')
    if (endpoint === 'control') {
      let raw = ''
      for await (const chunk of req) raw += chunk
      const payload = JSON.parse(raw)
      if (payload.action.kind === 'navigate') {
        assert.equal(payload.action.url, url + 'login')
        addressOpens++
      } else clicks++
      res.writeHead(502).end()
      return
    }
    assert.equal(endpoint, 'status')
    const latest = ++statusChecks >= 2
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ id, revision: addressOpens ? 4 : latest ? 3 : 2, phase: 'manual', frameSequence: rendered ? 3 : latest ? 2 : 1,
      width: 960, height: 600, url: latest ? url + 'login' : url, title: '', expiresAt: Date.now() + 60_000,
      ...(latest ? { jpeg: rendered ? 'ZGVm' : 'YWJj', ...(ready ? { reference } : {}) } : {}) }))
  })
  const workerUrl = await start(worker)
  t.after(() => { archive.resolve(); worker.closeAllConnections(); worker.close() })
  const config = { ...loadConfig({ NODE_ENV: 'test', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENGINE: 'runner',
    NEXO_LOCAL_OWNER: '1', NEXO_BROWSER_FULL_URL: workerUrl }), localMode: false }
  const context = createServices(config)
  t.mock.method(context.runner!, 'browserFrame', async () => { await archive.promise })
  const api = createServer(createApp(config, undefined, context))
  const base = await start(api)
  t.after(() => { api.closeAllConnections(); api.close() })
  const post = (path: string, body: object) => fetch(base + path, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'manual-click-reconcile' }, body: JSON.stringify(body) })
  const created = await post('/v1/missions', { goal: 'Cierra sesión', browserUrl: url })
  assert.equal(created.status, 202)
  const { id } = await created.json()
  const click = await post('/v1/missions/' + id + '/browser/input', { revision: 2, input: { event: 'click', x: 20, y: 20 } })
  assert.equal(click.status, 200)
  assert.equal((await click.json()).url, url + 'login')
  assert.equal(clicks, 1)
  assert.equal(statusChecks, 2)
  const address = await post('/v1/missions/' + id + '/browser/control', { kind: 'navigate', revision: 3, url: url + 'login' })
  assert.equal(address.status, 200)
  assert.equal((await address.json()).revision, 4)
  assert.equal(addressOpens, 1)
  const abort = AbortSignal.timeout(5000)
  try {
    const response = await fetch(base + '/v1/browser/' + id + '/frames', { signal: abort })
    const reader = response.body!.getReader()
    const readUntil = async (event: string) => {
      let received = ''
      while (!received.includes('event: ' + event + '\n')) {
        const { value, done } = await reader.read()
        assert.equal(done, false)
        received += new TextDecoder().decode(value)
      }
      return received
    }
    assert.match(await readUntil('frame'), /"jpeg":"YWJj"/)
    ready = true
    assert.match(await readUntil('browser.frame'), /"sequence":2/)
    rendered = true
    assert.match(await readUntil('frame'), /"jpeg":"ZGVm"/)
    await reader.cancel()
  } finally { archive.resolve() }
})

test('devolver el control solicitado por el Runner reanuda la misión en la página manual', async t => {
  let phase = 'agent', revision = 1, url = 'https://shop.example/'
  const worker = createServer(async (req, res) => {
    const [, , id, endpoint] = req.url!.split('/')
    if (endpoint === 'agent' || endpoint === 'control') {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk)
      const input = JSON.parse(Buffer.concat(chunks).toString())
      const action = input.action ?? input
      assert.equal(action.revision, revision++)
      if (action.kind === 'request_user') phase = 'manual'
      else if (action.kind === 'navigate') url = action.url
      else if (action.kind === 'resume') phase = 'agent'
      else assert.fail('Acción inesperada: ' + action.kind)
    }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ id, revision, phase, frameSequence: 1, width: 960, height: 600, url, title: '',
      expiresAt: Date.now() + 60_000, ...(phase === 'agent' ? { tree: 'textbox Contraseña [ref=7]' } : {}) }))
  })
  const workerUrl = await start(worker)
  t.after(() => { worker.closeAllConnections(); worker.close() })
  const config = { ...loadConfig({ NODE_ENV: 'test', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENGINE: 'runner',
    NEXO_LOCAL_OWNER: '1', NEXO_BROWSER_FULL_URL: workerUrl }), localMode: false }
  const context = createServices(config)
  const api = createServer(createApp(config, undefined, context))
  const base = await start(api)
  t.after(() => { api.closeAllConnections(); api.close() })
  const post = (path: string, body: object) => fetch(base + path, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'runner-full-manual-handoff' }, body: JSON.stringify(body) })
  const created = await post('/v1/missions', { goal: 'Haz login en shop.example' })
  assert.equal(created.status, 202)
  const { id } = await created.json()
  const runner = context.runner!
  const launch = { userId: 'local-owner', missionId: id, seq: 1 }
  const initial = (await runner.read(launch.userId, id))!
  assert.deepEqual(await context.runnerBrowser(launch, initial.jobToken!,
    { revision: 1, action: { kind: 'request_user', reason: 'Abre el formulario de acceso.' } }), { state: 'pending' })
  assert.equal((await runner.read(launch.userId, id))?.state, 'waiting_user')
  const path = '/v1/missions/' + id + '/browser'
  const login = 'https://login.example/form'
  assert.equal((await post(path + '/control', { kind: 'navigate', revision: 2, url: login })).status, 200)
  const response = await post(path + '/release', { revision: 3 })
  assert.equal(response.status, 200)
  assert.equal((await response.json()).phase, 'agent')
  const resumed = (await runner.read(launch.userId, id))!
  assert.equal(resumed.state, 'running')
  assert.equal(resumed.launchSeq, 2)
  const observed = await context.runnerBrowser({ ...launch, seq: 2 }, resumed.jobToken!, {})
  assert.equal('url' in observed && observed.url, login)
  assert.match('tree' in observed ? observed.tree ?? '' : '', /Contraseña/)
})

test('el Runner espera la verificación de login de FULL antes de recibir la observación final', async t => {
  const calls: string[] = []
  const worker = createServer((req, res) => {
    const [, , id, endpoint] = req.url!.split('/')
    calls.push(endpoint)
    const verified = calls.length === 3
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ id, revision: verified ? 5 : 4, phase: verified ? 'agent' : 'manual',
      frameSequence: 1, width: 960, height: 600, url: 'https://shop.example/account', title: 'Cuenta',
      expiresAt: Date.now() + 60_000, ...(verified
        ? { summary: 'El sitio respondió y ya no muestra el formulario de inicio de sesión.', tree: 'heading Cuenta' }
        : { verifyingLogin: true, summary: 'El sitio recibió el envío. Sigo comprobando el acceso.' }) }))
  })
  const workerUrl = await start(worker)
  t.after(() => { worker.closeAllConnections(); worker.close() })
  const config = { ...loadConfig({ NODE_ENV: 'test', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENGINE: 'runner',
    NEXO_LOCAL_OWNER: '1', NEXO_BROWSER_FULL_URL: workerUrl }), localMode: false }
  const context = createServices(config)
  const api = createServer(createApp(config, undefined, context))
  const base = await start(api)
  t.after(() => { api.closeAllConnections(); api.close() })
  const response = await fetch(base + '/v1/missions', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'runner-full-verify-login' },
    body: JSON.stringify({ goal: 'Haz login en shop.example', browserUrl: 'https://shop.example/' }) })
  assert.equal(response.status, 202)
  const { id } = await response.json()
  const launch = { userId: 'local-owner', missionId: id, seq: 1 }
  const mission = (await context.runner!.read(launch.userId, id))!
  const frame = await context.runnerBrowser(launch, mission.jobToken!, { revision: 4, action: { kind: 'click', ref: 9 } })
  assert.deepEqual(calls, ['open', 'observe', 'observe'])
  assert.equal('phase' in frame && frame.phase, 'agent')
  assert.equal('actionApplied' in frame && frame.actionApplied, false)
  assert.equal('tree' in frame && frame.tree, 'heading Cuenta')
  assert.equal('summary' in frame && frame.summary, 'El sitio respondió y ya no muestra el formulario de inicio de sesión.')
})

for (const mode of ['discovery', 'otp', 'sso', 'recovery', 'recovery-race', 'recovery-denied', 'uncertain']) test(mode === 'otp' ? 'el reto OTP reemplaza la tarjeta sin exponer el código al Runner'
  : mode === 'recovery' ? 'un envío SSO recupera FULL y cifra una sola vez para la solicitud nueva'
  : mode === 'recovery-race' ? 'un 409 antes del envío permite recuperar y reenviar una sola vez'
  : mode === 'recovery-denied' ? 'la recuperación SSO no despacha si cambia el destino'
  : mode === 'uncertain' ? 'una respuesta incierta del operador nunca repite el envío'
  : mode === 'sso' ? 'la tarjeta SSO vincula el sobre y el llavero al destinatario del formulario'
  : 'un login por nombre descubre la portada y vincula la tarjeta al origen del formulario y del titular', async t => {
  const recovering = mode.startsWith('recovery'), deniedRecovery = mode === 'recovery-denied'
  const mfa = mode === 'otp', recipientOrigin = mode === 'sso' || recovering ? 'https://accounts.enel.com' : undefined
  const requestId = randomUUID(), origin = recipientOrigin ? 'https://www.endesaclientes.com' : 'https://example.com'
  const password = 'valor-ficticio-de-prueba', vaultOrigin = recipientOrigin ?? origin
  const homepage = mfa ? origin + '/' : 'https://www.example.com/'
  const { privateKey, publicKey } = generateKeyPairSync('x25519')
  const recoveryUrl = origin + '/login.html'
  const credential = { id: requestId, origin, recipientOrigin, recoveryUrl, publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url') }
  const newKeys = generateKeyPairSync('x25519')
  const fresh = { ...credential, id: randomUUID(), recipientOrigin: deniedRecovery ? 'https://other.example' : recipientOrigin,
    publicKey: newKeys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url') }
  const challenge = { ...credential, id: randomUUID(), fieldRef: randomUUID(), expiresAt: Date.now() + 120_000 }
  const otp = 'test1234'
  let transmitted: string | undefined, applied = 0, requested = false, entered = mfa
  let blankLogin = false, wentBack = false
  let expired = false, recoveryActions = 0, submissions = 0
  const worker = createServer(async (req, res) => {
    const [, , id, endpoint] = req.url!.split('/')
    if (expired && endpoint === 'status') {
      res.writeHead(404, { 'Content-Type': 'application/json' }).end('{}')
      return
    }
    if (endpoint === 'open' || endpoint === 'agent') {
      let raw = ''
      for await (const chunk of req) raw += chunk
      if (endpoint === 'open') {
        assert.deepEqual(JSON.parse(raw), expired ? { uid: 'local-owner', url: recoveryUrl, recover: true }
          : { uid: 'local-owner', url: homepage })
        if (expired) { expired = false; requested = false }
      }
      else if (mode === 'discovery' && blankLogin) {
        assert.deepEqual(JSON.parse(raw), { kind: 'navigate', url: homepage, revision: 1 })
        blankLogin = false
        wentBack = true
      } else if (mode === 'discovery' && !wentBack) {
        assert.deepEqual(JSON.parse(raw), { kind: 'click', ref: 9, revision: 1 })
        blankLogin = true
      } else if (!entered) {
        assert.deepEqual(JSON.parse(raw), { kind: 'click', ref: 8, revision: 1 })
        entered = true
      } else {
        assert.deepEqual(JSON.parse(raw), { kind: 'request_credential', ref: 7, revision: 1 })
        requested = true
      }
    }
    if (endpoint === 'control') {
      let raw = ''
      for await (const chunk of req) raw += chunk
      transmitted = raw
      const { action } = JSON.parse(raw)
      if (action.kind === 'recover_credential') {
        recoveryActions++
        assert.equal(action.url, recoveryUrl)
        assert.equal(action.origin, origin)
        assert.equal(action.recipientOrigin, recipientOrigin)
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
          id, revision: 2, frameSequence: 0, phase: 'manual', credential: fresh,
          width: 960, height: 600, title: '', url: recoveryUrl, expiresAt: Date.now() + 60_000,
        }))
        return
      }
      submissions++
      if (mode === 'recovery-race' && submissions === 1) {
        expired = true
        res.writeHead(409, { 'Content-Type': 'application/json' }).end('{}')
        return
      }
      const { box } = action
      const key = diffieHellman({ privateKey: recoveryActions ? newKeys.privateKey : privateKey,
        publicKey: createPublicKey({ key: Buffer.from(box.publicKey, 'base64url'), format: 'der', type: 'spki' }) })
      const cipher = createDecipheriv('aes-256-gcm', key, Buffer.from(box.nonce, 'base64'))
      const second = mfa && applied === 1
      if (second) {
        assert.equal(action.kind, 'fillCredential')
        assert.equal(action.field, 'otp')
        assert.equal(action.fieldRef, challenge.fieldRef)
      }
      cipher.setAAD(Buffer.from(JSON.stringify(second
        ? [challenge.id, origin, 'local-owner', id, 3, challenge.fieldRef, challenge.expiresAt, 'otp']
        : recipientOrigin ? [recoveryActions ? fresh.id : requestId, origin, recipientOrigin] : [requestId, origin])))
      cipher.setAuthTag(Buffer.from(box.tag, 'base64'))
      assert.deepEqual(JSON.parse(Buffer.concat([cipher.update(Buffer.from(box.ciphertext, 'base64')), cipher.final()]).toString()),
        second ? { otp } : { password })
      assert.equal(action.origin, origin)
      assert.equal(action.recipientOrigin, recipientOrigin)
      applied++
      if (mode === 'uncertain') {
        res.writeHead(503, { 'Content-Type': 'application/json' }).end('{}')
        return
      }
    }
    res.setHeader('Content-Type', 'application/json')
    const waitingOtp = mfa && applied === 1
    res.end(JSON.stringify({ id, revision: (requested ? 2 : 1) + applied,
      phase: waitingOtp || requested && !applied ? 'manual' : applied ? 'finished' : 'agent', frameSequence: 0,
      width: 960, height: 600, title: blankLogin ? 'SSO Login' : '',
      url: entered ? origin : blankLogin ? homepage + 'es/login' : homepage, expiresAt: Date.now() + 60_000,
      ...(waitingOtp ? { credential: challenge } : requested && !applied ? { credential } : {
        tree: entered ? 'textbox Contraseña [ref=7]' : blankLogin ? '' :
          'link Área de clientes [ref=8]\nlink Iniciar sesión [ref=9]',
        ...(entered || blankLogin ? {} : { accountControls: [
          { kind: 'access', ref: 8, name: 'Área de clientes', header: true },
          { kind: 'registration', ref: 10, name: 'Registrarse en el Área Cliente', header: false },
        ] }) }) }))
  })
  const full = await start(worker)
  t.after(() => { worker.closeAllConnections(); worker.close() })
  const config = { ...loadConfig({ NODE_ENV: 'test', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENGINE: 'runner',
    NEXO_LOCAL_OWNER: '1', NEXO_BROWSER_FULL_URL: full }), localMode: false }
  const context = createServices(config)
  const api = createServer(createApp(config, undefined, context))
  const base = await start(api)
  t.after(() => { api.closeAllConnections(); api.close() })
  const json = (path: string, method: string, body?: object) => fetch(base + '/v1/' + path, { method, headers: {
    'Content-Type': 'application/json', 'Idempotency-Key': 'runner-credential-integration',
  }, ...(body ? { body: JSON.stringify(body) } : {}) })
  const entryResponse = await json('me/credentials', 'POST', { label: 'Prueba', origin: vaultOrigin, password })
  assert.equal(entryResponse.status, 201)
  const entry = await entryResponse.json()
  assert.deepEqual(Object.keys(entry).sort(), ['id', 'label', 'origin'])
  const other = await context.credentials!.add('local-owner', { label: 'Otro sitio', origin: 'https://other.example.com', password })
  const otherUser = await context.credentials!.add('other-user', { label: 'Otra cuenta', origin: vaultOrigin, password })
  const goal = mfa ? 'Haz login en example.com' : 'Haz login en Marca Aurora'
  const mission = await json('missions', 'POST', { goal })
  assert.equal(mission.status, 202)
  const { id } = await mission.json()
  const stored = (await context.runner!.read('local-owner', id))!
  assert.equal(stored.browserUrl, mfa ? homepage : undefined)
  const launch = { userId: 'local-owner', missionId: id, seq: 1 }
  if (!mfa) {
    for (const url of ['https://127.0.0.1/', 'https://example.com/?token=falso']) {
      const denied = await context.runnerBrowser(launch, stored.jobToken!, { action: { kind: 'navigate', url } })
      assert.equal('actionApplied' in denied && denied.actionApplied, false)
      assert.equal((await context.runner!.read('local-owner', id))?.browserUrl, undefined)
    }
    const landing = await context.runnerBrowser(launch, stored.jobToken!,
      { action: { kind: 'navigate', url: mode === 'discovery' ? homepage + 'es/login' : homepage } })
    assert.ok('tree' in landing)
    assert.match(landing.tree ?? '', /Área de clientes/)
    assert.deepEqual(landing.accountControls, [
      { kind: 'access', ref: 8, name: 'Área de clientes', header: true },
      { kind: 'registration', ref: 10, name: 'Registrarse en el Área Cliente', header: false },
    ])
    assert.match(landing.guidance ?? '', /enlace de registro del área cliente, síguelo/)
    assert.match(landing.guidance ?? '', /vuelve a observar sin action antes de pedir ayuda/)
    assert.equal((await context.runner!.read('local-owner', id))?.browserUrl, homepage)
    const replay = await json('missions', 'POST', { goal })
    assert.equal(replay.status, 202)
    assert.equal((await replay.json()).id, id)
    if (mode === 'discovery') {
      const denied = await context.runnerBrowser(launch, stored.jobToken!,
        { revision: 1, action: { kind: 'navigate', url: homepage + 'es/login' } })
      assert.match('guidance' in denied ? denied.guidance ?? '' : '', /no muestra formulario, vuelve con navigate/)
      assert.equal('actionApplied' in denied && denied.actionApplied, false)
      const blank = await context.runnerBrowser(launch, stored.jobToken!, { revision: 1, action: { kind: 'click', ref: 9 } })
      assert.equal('title' in blank && blank.title, 'SSO Login')
      const back = await context.runnerBrowser(launch, stored.jobToken!, { revision: 1, action: { kind: 'navigate', url: homepage } })
      assert.match('tree' in back ? back.tree ?? '' : '', /Área de clientes/)
    }
    await context.runnerBrowser(launch, stored.jobToken!, { revision: 1, action: { kind: 'click', ref: 8 } })
  }
  const frame = await context.runnerBrowser(launch, stored.jobToken!, {})
  assert.ok('tree' in frame)
  assert.match(frame.tree ?? '', /Contraseña \[ref=7\]/)
  const op = await fetch(base + '/internal/runner/browser', { method: 'POST', headers: {
    'Content-Type': 'application/json', 'X-Nexo-Runner-Token': stored.jobToken!,
  }, body: JSON.stringify({ launch, payload: { revision: 1, action: { kind: 'click' } } }) })
  assert.equal(op.status, 200)
  assert.deepEqual(await op.json(), JSON.parse(JSON.stringify({ ...frame, actionApplied: false })))
  assert.deepEqual(await context.runnerBrowser(launch, stored.jobToken!,
    { revision: 2, action: { kind: 'request_credential', ref: 7 } }), { ...frame, actionApplied: false })
  assert.equal(requested, false)
  assert.deepEqual(await context.runnerBrowser(launch, stored.jobToken!,
    { revision: 1, action: { kind: 'request_credential', ref: 7 } }), { state: 'pending' })
  const [item] = await context.runner!.attention('local-owner')
  assert.equal(item.kind, 'credential')
  assert.equal(item.credentialOrigin, origin)
  assert.equal(item.credentialRecipientOrigin, recipientOrigin)
  assert.equal((await json('attention/' + requestId + '/resolve', 'POST', { choice: 'submitted' })).status, 403)
  const path = 'missions/' + id + '/browser/credentials/' + requestId
  assert.deepEqual(await (await json(path, 'GET')).json(), { entries: [entry] })
  const select = (id: string) => ({ kind: 'saved', id, ...(recipientOrigin ? { destination: { origin, recipientOrigin } } : {}) })
  for (const denied of [other, otherUser]) assert.equal((await json(path, 'POST', select(denied.id))).status, 404)
  if (recipientOrigin) {
    assert.equal((await json(path, 'POST', { kind: 'saved', id: entry.id })).status, 409)
    assert.equal((await json(path, 'POST', { ...select(entry.id),
      destination: { origin, recipientOrigin: 'https://other.example.com' } })).status, 409)
    const pageEntry = await context.credentials!.add('local-owner', { label: 'Página del formulario', origin, password })
    assert.equal((await json(path, 'POST', select(pageEntry.id))).status, 404)
  }
  assert.equal(applied, 0)
  if (recovering) {
    expired = mode !== 'recovery-race'
    const response = await json(path, 'POST', select(entry.id))
    assert.equal(response.status, deniedRecovery ? 410 : 200)
    assert.deepEqual(await response.json(), deniedRecovery ? { error: 'La página caducó. Vuelve a abrirla para iniciar sesión.' } : { recovered: true })
    assert.equal(recoveryActions, 1)
    assert.equal(applied, deniedRecovery ? 0 : 1)
    assert.equal(submissions, deniedRecovery ? 0 : mode === 'recovery-race' ? 2 : 1)
    if (!deniedRecovery) assert.ok(transmitted && !transmitted.includes(password))
    return
  }
  if (mode === 'uncertain') {
    assert.equal((await json(path, 'POST', select(entry.id))).status, 502)
    assert.equal((await json(path, 'POST', select(entry.id))).status, 423)
    assert.equal(recoveryActions, 0)
    assert.equal(submissions, 1)
    return
  }
  assert.equal((await json(path, 'POST', select(entry.id))).status, 200)
  assert.equal((await json(path, 'POST', select(entry.id))).status, 409)
  assert.equal(applied, 1)
  assert.ok(transmitted && !transmitted.includes(password))
  assert.ok(!JSON.stringify(await context.runner!.store.events('local-owner', id)).includes(password))
  if (mfa) {
    const [otpItem] = await context.runner!.attention('local-owner')
    assert.equal(otpItem?.credentialField, 'otp')
    assert.equal(otpItem?.id, challenge.id)
    assert.equal((await context.runner!.read('local-owner', id))?.state, 'waiting_user')
    const otpPath = 'missions/' + id + '/browser/credentials/' + challenge.id
    assert.equal((await json(otpPath, 'POST', { kind: 'saved', id: entry.id })).status, 400)
    const response = await json(otpPath, 'POST', { kind: 'otp', otp })
    assert.equal(response.status, 200)
    assert.ok(!(await response.text()).includes(otp))
    assert.equal((await json(otpPath, 'POST', { kind: 'otp', otp })).status, 409)
    assert.equal(applied, 2)
    assert.ok(transmitted && !transmitted.includes(otp))
    assert.ok(!JSON.stringify(await context.runner!.store.events('local-owner', id)).includes(otp))
  }
  assert.deepEqual(await context.runner!.attention('local-owner'), [])

  const withAttachment = await fetch(base + '/v1/missions', { method: 'POST', headers: {
    'Content-Type': 'application/json', 'Idempotency-Key': 'runner-login-with-attachment',
  }, body: JSON.stringify({ goal: 'Haz login en example.com', attachments: ['instrucciones.txt'] }) })
  assert.equal(withAttachment.status, 202)
  const attached = await context.runner!.read('local-owner', (await withAttachment.json()).id)
  assert.equal(attached?.browserUrl, undefined)
  assert.deepEqual(attached?.attachments, ['instrucciones.txt'])
})

test('solo una orden de iniciar sesión con un destino público activa el flujo de credenciales', () => {
  assert.deepEqual(loginBrowserIntent('Por favor, identifícate en example.com'), { browserUrl: 'https://example.com/' })
  assert.deepEqual(loginBrowserIntent('Haz login en example.com siguiendo la guía de https://other.example.org/'), { browserUrl: 'https://example.com/' })
  assert.deepEqual(loginBrowserIntent('Haz login en Marca Aurora (guía: https://other.example.org/)'), { browserDiscovery: true })
  assert.deepEqual(loginBrowserIntent('Inicia sesión en el sitio'), { browserDiscovery: true })
  assert.equal(loginBrowserIntent('¿Cómo iniciar sesión en example.com?'), undefined)
  assert.equal(loginBrowserIntent('Dime los precios en example.com'), undefined)
  for (const goal of ['Haz login en http://example.com', 'Haz login en https://example.com/?token=secret']) {
    assert.throws(() => loginBrowserIntent(goal), { status: 400 })
  }
  for (const goal of ['Haz login siguiendo la guía de https://other.example.org/',
    'Haz login en example.com o example.org', 'Haz login en Aurora o example.org']) {
    assert.throws(() => loginBrowserIntent(goal), { status: 400, message: '¿En qué sitio quieres iniciar sesión? Indica su dirección HTTPS.' })
  }
  for (const goal of ['Haz login en https://example.com/#login', 'Haz login en example.com#login', 'Haz login en https://example.com/#']) {
    assert.throws(() => loginBrowserIntent(goal), { status: 400 })
  }
})

for (const [choice, observed] of [['approve', false], ['approve_all', false], ['reject', false],
  ['approve', true], ['reject', true]] as const) test(observed
  ? `el Runner resuelve ${choice} con una sola aprobación de analítica registrada en una revisión anterior`
  : `el Runner firma ${choice} por ID con otra decisión pendiente`, async t => {
  const signingKey = 'delegación de prueba para navegador aislado'
  const approvalKey = 'firma F5 de prueba para decisiones y efectos'
  const approvalId = '89e0487a-4c34-417d-ad22-fc1855107ea5'
  const asynchronous = choice !== 'approve'
  const approval = observed
    ? { id: approvalId, target: 'https://metrics.col.movistar.es/g/collect', label: 'POST', canApproveAll: false, fields: [] }
    : { id: approvalId, target: 'https://example.com/', label: 'Enviar', canApproveAll: choice === 'approve_all',
      fields: [{ name: 'Mensaje', value: 'Confirmo' }] }
  let applied = 0
  let revision = 2
  let inputs = 0
  let droppedStatus = 0
  let dropNextStatus = false
  const worker = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const payload = raw ? JSON.parse(raw) : {}
    const [, , id, endpoint] = (req.url ?? '').split('/')
    if (endpoint === 'status' && dropNextStatus) {
      dropNextStatus = false
      droppedStatus++
      req.socket.destroy()
      return
    }
    if (payload.action?.kind === 'input') {
      assert.deepEqual(payload.action, { kind: 'input', revision: 16, event: 'text', text: 'ficticio' })
      inputs++
    }
    if (payload.action?.kind === 'decision') {
      assert.deepEqual(payload.action, { kind: 'decision', id: approvalId, revision: observed ? 16 : 2, choice })
      assert.deepEqual(payload.delegation, signBrowserDelegation(signingKey, id, 'local-owner', payload.action, payload.delegation.expires - 30_000))
      const path = context.runner!.store.mission('local-owner', id)
      const [record] = await context.runner!.store.list<RunnerApproval>(path + '/externalApprovals')
      const item = (await context.runner!.store.events('local-owner', id)).find(event =>
        event.type === 'attention.resolved' && event.resolution.choice === choice)
      assert.ok(item?.type === 'attention.resolved')
      assert.equal(record.state, 'executing')
      assert.equal(verifyRunnerApproval(approvalKey, 'local-owner', id, item.itemId, record.action, record.expiresAt, choice, record.proof), true)
      assert.equal(verifyRunnerApproval(approvalKey, 'local-owner', id, item.itemId, record.action + ' ', record.expiresAt, choice, record.proof), false)
      applied++
      revision++
    }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ id, revision, phase: applied ? 'finished' : 'approval', frameSequence: 1,
      width: 960, height: 600, title: 'Prueba', url: 'https://example.com/', expiresAt: Date.now() + 60_000,
      reference: 'gs://browser-test/frame.jpg',
      ...(!applied && endpoint !== 'open' ? { approval } : {}) }))
  })
  const full = await start(worker)
  t.after(() => { worker.closeAllConnections(); worker.close() })
  const config = loadConfig({ NODE_ENV: 'test', NEXO_STORE: 'memory', NEXO_ENGINE: 'runner', NEXO_LOCAL_OWNER: '1',
    NEXO_BROWSER_FULL_URL: full, NEXO_BROWSER_HMAC_KEY: signingKey, NEXO_APPROVAL_HMAC_KEY: approvalKey })
  const context = createServices(config)
  const api = createServer(createApp(config, undefined, context))
  registerBrowserSocket(api, context)
  const base = await start(api)
  t.after(() => { api.closeAllConnections(); api.close() })
  const result = await fetch(base + '/v1/missions', { method: 'POST', headers: {
    'Content-Type': 'application/json', 'Idempotency-Key': 'runner-browser-integration',
  }, body: JSON.stringify({ goal: 'Abrir el navegador', browserUrl: 'https://example.com/' }) })
  assert.equal(result.status, 202)
  const { id, browserUrl } = await result.json()
  assert.equal(browserUrl, 'https://example.com/')
  const stored = (await context.runner!.read('local-owner', id))!
  assert.equal(await context.store.read(id), undefined)
  const launch = { userId: 'local-owner', missionId: id, seq: 1 }
  const runner = context.runner!
  const decision = { id: 'runner-decision', missionId: id, kind: 'decision' as const, title: '¿Cómo seguimos?',
    state: 'open' as const, createdAt: Date.now(), options: [{ id: 'continue', label: 'Continuar', style: 'primary' as const }] }
  const requestDecision = () => runner.checkpoint(launch, stored.jobToken!, {
    checkpointId: 'decision-during-approval', events: [{ type: 'attention.requested', item: decision }],
  })
  const decideAgent = () => fetch(base + '/v1/attention/' + decision.id + '/resolve', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ choice: 'continue' }) })
  const endpoint = base + '/v1/missions/' + id + '/browser'
  const decide = (revision: number) => fetch(endpoint + '/control', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision, kind: 'decision', id: approvalId, choice }) })
  if (observed) {
    const effectId = 'effect-from-previous-approval-key'
    const path = runner.store.mission('local-owner', id)
    const expiresAt = Date.now() + 180_000
    await runner.store.change(async tx => {
      tx.set(path, { ...stored, state: 'waiting_user', launchSeq: 4, attentionCount: 1, pendingAttentionId: effectId,
        externalApprovalId: effectId, externalApprovalSweepAt: expiresAt })
      tx.set(path + '/externalApprovals/' + effectId, {
        state: 'pending', expiresAt, action: JSON.stringify({ kind: 'browser', ...approval, revision: 15 }),
      } satisfies RunnerApproval)
      tx.set(path + '/attention/' + effectId, { id: effectId, missionId: id, kind: 'approval', state: 'open',
        title: '¿Confirmas esta acción en el navegador?', createdAt: Date.now(), options: [{ id: 'approve' }, { id: 'reject' }] })
      tx.set(runner.store.user('local-owner') + '/attention/' + effectId, { missionId: id })
    })
    revision = 16
    if (choice === 'reject') {
      const registration = t.mock.method(context, 'recordBrowserApproval', async () => {
        throw new Problem(409, 'La misión ya tiene una atención pendiente.')
      })
      const socket = new WebSocket(endpoint.replace('http:', 'ws:') + '/socket', { origin: base })
      t.after(() => socket.terminate())
      await once(socket, 'open')
      const received = once(socket, 'message')
      socket.send(JSON.stringify({ revision, input: { event: 'text', text: 'ficticio' } }))
      const [message] = await received
      assert.equal(JSON.parse(message.toString()).frame.approval.id, approvalId)
      assert.equal(inputs, 1)
      assert.equal(registration.mock.callCount(), 1)
      registration.mock.restore()
      socket.close()
    }
    assert.equal((await decide(15)).status, 409)
    assert.equal((await decide(16)).status, 200)
    assert.equal(applied, 1)
    assert.equal((await runner.read('local-owner', id))?.launchSeq, 5)
    assert.deepEqual(await runner.attention('local-owner'), [])
    return
  }
  if (asynchronous) {
    await requestDecision()
    const controller = new AbortController()
    try {
      const response = await fetch(base + '/v1/browser/' + id + '/frames', { signal: controller.signal })
      const stream = response.body!.getReader()
      let received = ''
      while (!received.includes('event: frame\n')) {
        const { value, done } = await stream.read()
        assert.equal(done, false)
        received += new TextDecoder().decode(value)
      }
      assert.match(received, new RegExp(approvalId))
    } finally { controller.abort() }
  } else {
    const waiting = await context.runnerBrowser(launch, stored.jobToken!, {})
    assert.equal(waiting.state, 'pending')
    await requestDecision()
  }
  const items = await runner.attention('local-owner')
  assert.deepEqual(items.map(item => item.kind).sort(), ['approval', 'decision'])
  const item = items.find(item => item.kind === 'approval')!
  assert.match(item.preview?.type === 'text' ? item.preview.content : '', /Confirmo/)
  assert.match(item.preview?.type === 'text' ? item.preview.content : '', /Un inicio de sesión en otro origen requiere otra aprobación/)
  assert.equal((await fetch(endpoint)).status, 200)
  assert.equal((await fetch(endpoint)).status, 200)
  assert.equal((await context.runner!.store.events('local-owner', id)).filter(event => event.type === 'browser.frame').length, 1)
  assert.equal((await decide(1)).status, 409)
  assert.equal(applied, 0)
  const assertWaiting = async (kind: string) => {
    const mission = await runner.read('local-owner', id)
    assert.equal(mission?.state, 'waiting_user')
    assert.equal(mission?.launchSeq, 1)
    assert.deepEqual((await runner.attention('local-owner')).map(item => item.kind), [kind])
  }
  if (!asynchronous) {
    assert.equal((await decideAgent()).status, 200)
    await assertWaiting('approval')
  }
  if (asynchronous) assert.equal((await decide(2)).status, 200)
  else {
    dropNextStatus = true
    const response = await fetch(base + '/v1/attention/' + item.id + '/resolve', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ choice }) })
    assert.equal(response.status, 200)
    assert.equal(droppedStatus, 1)
  }
  if (asynchronous) {
    await assertWaiting('decision')
    assert.equal((await decideAgent()).status, 200)
  }
  assert.equal((await decide(2)).status, 409)
  assert.equal(applied, 1)
  assert.equal((await runner.read('local-owner', id))?.launchSeq, 2)
  assert.deepEqual(await runner.attention('local-owner'), [])
})

test('el operador interpreta las referencias numéricas del modelo al rellenar un formulario', async () => {
  const view = { phase: 'agent', revision: 2, tree: 'textbox Nombre [ref=37]' } as FullBrowserView
  const actions: unknown[] = []
  const worker = { async operation(_id: string, endpoint: string, action: unknown) {
    if (endpoint === 'agent') actions.push(action)
    return view
  } }
  await assert.rejects(operateFull(worker, { async prompt() { return '{"kind":"type","ref":"37","text":"Alba Ejemplo"}' } },
    'mission', 'owner', 'https://example.org/', 'Rellena el nombre'), BrowserWaiting)
  assert.deepEqual(actions, [{ kind: 'type', ref: 37, text: 'Alba Ejemplo', revision: 2 }])
})

test('el operador legacy solicita una credencial y pasa a manual si FULL rechaza el formulario', async () => {
  const view = { phase: 'agent', revision: 2, tree: 'textbox Clave [ref=37]' } as FullBrowserView
  for (const supported of [true, false]) {
    const actions: Record<string, unknown>[] = []
    const worker = { async operation(_id: string, endpoint: string, action: unknown) {
      if (endpoint === 'agent') {
        const request = action as Record<string, unknown>
        actions.push(request)
        if (!supported && request.kind === 'request_credential') throw new Problem(422, 'Formulario no compatible')
      }
      return view
    } }
    await assert.rejects(operateFull(worker, { async prompt(instruction) {
      assert.match(instruction, /usa request_credential/)
      return '{"kind":"request_credential","ref":37}'
    } }, 'mission', 'owner', 'https://example.org/', 'Inicia sesión', undefined, true), BrowserWaiting)
    assert.deepEqual(actions.map(action => [action.kind, action.revision]), supported
      ? [['request_credential', 2]] : [['request_credential', 2], ['request_user', 2]])
  }
})

test('la tarjeta legacy resuelve únicamente el reto FULL activo y omitir devuelve el control manual', async t => {
  const request = randomUUID(), origin = 'https://example.org'
  const { publicKey } = generateKeyPairSync('x25519')
  const credential = { id: request, origin, publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url') }
  let skipped = false
  const worker = createServer(async (req, res) => {
    const [, , id, endpoint] = (req.url ?? '').split('/')
    if (endpoint === 'control') {
      let raw = ''
      for await (const chunk of req) raw += chunk
      assert.deepEqual(JSON.parse(raw).action, { kind: 'skip_credential', id: request, revision: 2, manual: true })
      skipped = true
    }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ id, revision: skipped ? 3 : 2, phase: 'manual', frameSequence: 1,
      width: 960, height: 600, title: 'Prueba', url: origin, expiresAt: Date.now() + 60_000,
      ...(!skipped ? { credential } : {}) }))
  })
  const full = await start(worker)
  t.after(() => { worker.closeAllConnections(); worker.close() })
  const config = loadConfig({ NODE_ENV: 'test', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_LOCAL_OWNER: '1',
    NEXO_BROWSER_FULL_URL: full })
  const context = createServices(config)
  const api = createServer(createApp(config, undefined, context))
  const base = await start(api)
  t.after(() => { api.closeAllConnections(); api.close() })
  const created = await fetch(base + '/v1/missions', { method: 'POST', headers: {
    'Content-Type': 'application/json', 'Idempotency-Key': 'legacy-browser-credential',
  }, body: JSON.stringify({ goal: 'Abrir el navegador', browserUrl: origin }) })
  assert.equal(created.status, 202)
  const { id } = await created.json()
  await context.credentials!.add('local-owner', { label: 'Prueba', origin, password: 'sintético' })
  const path = base + '/v1/missions/' + id + '/browser/credentials/'
  assert.equal((await fetch(path + randomUUID())).status, 409)
  const active = await fetch(path + request)
  assert.equal(active.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual((await active.json()).entries.map((entry: object) => Object.keys(entry).sort()), [['id', 'label', 'origin']])
  assert.equal((await fetch(path + request, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'skip' }) })).status, 204)
  assert.equal(skipped, true)
  assert.equal((await fetch(path + request)).status, 409)
})

test('las rutas de misión y el visor autorizan solo entradas manuales y registran antes de ejecutar', async t => {
  let phase = 'manual', revision = 1
  const signingKey = 'delegación local de prueba con más de 32 caracteres'
  const approvalId = '89e0487a-4c34-417d-ad22-fc1855107ea5'
  let observedAudit = false, missionUrl = ''
  const worker = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const payload = raw ? JSON.parse(raw) : {}
    const action = payload.action ?? payload
    const id = (req.url ?? '').split('/')[2]
    if (payload.action) {
      assert.equal(payload.delegation.user, 'local-owner')
      assert.deepEqual(payload.delegation, signBrowserDelegation(signingKey, id, 'local-owner', action, payload.delegation.expires - 30_000))
    }
    if (action.kind === 'input') {
      assert.deepEqual(action, { kind: 'input', revision: 1, event: 'text', text: 'ficticio' })
      phase = 'approval'; revision++
    }
    if (action.kind === 'decision') {
      assert.ok(action.actor === undefined)
      const mission = await (await fetch(missionUrl)).json()
      observedAudit = mission.events.some((event: { type: string; detail: string }) =>
        event.type === 'attention.resolved' && event.detail === 'browser:' + approvalId + ':approve')
      phase = 'finished'; revision++
    }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ id, phase, revision, frameSequence: 1, width: 960, height: 600, title: 'Prueba',
      url: 'https://example.com/', expiresAt: Date.now() + 60_000, ...(phase === 'approval'
        ? { approval: { id: approvalId, target: 'https://example.com/', label: 'POST', fields: [] } } : {}) }))
  })
  const workerUrl = await start(worker)
  t.after(() => { worker.closeAllConnections(); worker.close() })
  const config = loadConfig({ NODE_ENV: 'test', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_LOCAL_OWNER: '1',
    NEXO_BROWSER_FULL_URL: workerUrl, NEXO_BROWSER_HMAC_KEY: signingKey })
  const api = createServer()
  const context = createServices(config)
  registerBrowserSocket(api, context)
  api.on('request', createApp(config, undefined, context))
  const base = await start(api)
  t.after(() => { api.closeAllConnections(); api.close() })
  const result = await fetch(base + '/v1/missions', { method: 'POST', headers: {
    'Content-Type': 'application/json', 'Idempotency-Key': 'browser-full-integration',
  }, body: JSON.stringify({ goal: 'Abrir el navegador', browserUrl: 'https://example.com/' }) })
  assert.equal(result.status, 202)
  const { id } = await result.json()
  missionUrl = base + '/v1/missions/' + id
  const browserUrl = missionUrl + '/browser'
  assert.equal((await fetch(browserUrl)).status, 200)
  assert.equal((await fetch(base + '/v1/missions/' + '0'.repeat(64) + '/browser')).status, 404)
  const socketUrl = browserUrl.replace('http:', 'ws:') + '/socket'
  const foreign = new WebSocket(socketUrl, { origin: 'https://other.example' })
  await once(foreign, 'error')
  const socket = new WebSocket(socketUrl, { origin: base })
  t.after(() => socket.terminate())
  await once(socket, 'open')
  socket.send(JSON.stringify({ revision: 1, input: { event: 'text', text: 'ficticio' } }))
  const [message] = await once(socket, 'message')
  assert.equal(JSON.parse(message.toString()).frame.approval.id, approvalId)
  const decision = await fetch(browserUrl + '/control', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision, kind: 'decision', id: approvalId, choice: 'approve' }) })
  assert.equal(decision.status, 200)
  assert.equal(observedAudit, true)
  socket.close()
})
