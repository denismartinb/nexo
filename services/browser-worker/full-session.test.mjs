import assert from 'node:assert/strict'
import { createCipheriv, createPublicKey, diffieHellman, generateKeyPairSync, randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { BrowserArtifacts } from './full-artifacts.mjs'
import { FullSession } from './full-session.mjs'
import { job, proxyJob } from './full-jobs.mjs'
import { errors } from 'playwright'
import { BrowserBudget, publicTarget } from './network.mjs'

const site = 'https://shop.example/'
const html = body => ({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body })
const redirect = location => ({ status: 302, headers: { location }, body: '' })

test('la apertura registra solo etapa y categoría de fallos de identidad y artefactos', async t => {
  const warn = t.mock.method(console, 'warn', () => {})
  const failure = status => Object.assign(new Error('https://private.example?token=secret'), {
    response: { status, data: 'private body' }, code: 'private token',
  })
  for (const [stage, status] of [['auth_init', 404], ['sts', 404], ['gcs-read', 400], ['kms', 403]]) {
    const work = await mkdtemp('/tmp/nexo-diagnostics-')
    try {
      const auth = { getClient: async () => {
        if (stage === 'auth_init') throw failure(status)
        return {
          getAccessToken: async () => { if (stage === 'sts') throw failure(status) },
          request: async ({ url }) => {
            if (stage === 'sts') assert.fail('Un 404 de identidad no indica ausencia del perfil.')
            if (stage === 'gcs-read' || new URL(url).hostname === 'cloudkms.googleapis.com') throw failure(status)
            return { headers: new Headers({ 'x-goog-generation': '1' }), data: { key: 'private key' } }
          },
        }
      } }
      const artifacts = new BrowserArtifacts({ bucket: 'test', ring: 'projects/test/locations/global/keyRings/test', auth })
      const session = new FullSession({ id: 'test', user: 'test', work, artifacts })
      await assert.rejects(session.open(site))
      assert.equal(session.view().phase, 'finished')
    } finally { await rm(work, { recursive: true, force: true }) }
  }
  assert.deepEqual(warn.mock.calls.map(call => call.arguments), [
    [JSON.stringify({ stage: 'preflight', status: 404, category: 'auth_init' })],
    [JSON.stringify({ stage: 'preflight', status: 404, category: 'sts' })],
    [JSON.stringify({ stage: 'read_profile', status: 400, category: 'http' })],
    [JSON.stringify({ stage: 'read_profile', status: 403, category: 'kms' })],
  ])
})

test('el proxy distingue un fallo de conexión de una respuesta del Pod sin registrar el cuerpo', async t => {
  const warn = t.mock.method(console, 'warn', () => {})
  const id = 'a'.repeat(64)
  const kubeRequest = async () => ({ status: 200, data: { items: [
    { status: { podIP: '10.21.0.2', conditions: [{ type: 'Ready', status: 'True' }] } },
  ] } })
  const error = new TypeError('https://private.example?token=secret', { cause: { code: 'ECONNREFUSED' } })
  await assert.rejects(proxyJob(id, 'observe', undefined, { kubeRequest, fetchPod: async () => { throw error } }), error)
  const upstream = { error: 'private body' }
  assert.deepEqual(await proxyJob(id, 'observe', undefined, { kubeRequest,
    fetchPod: async () => ({ status: 502, json: async () => upstream }) }), { status: 502, data: upstream })
  assert.deepEqual(warn.mock.calls.map(call => call.arguments), [
    [JSON.stringify({ stage: 'preflight', category: 'proxy_pod' })],
    [JSON.stringify({ stage: 'preflight', status: 502, category: 'proxy_upstream' })],
  ])
})

test('el proxy da margen al envío de credenciales sin alargar las demás llamadas', async t => {
  const timeouts = []
  t.mock.method(AbortSignal, 'timeout', ms => {
    timeouts.push(ms)
    return new AbortController().signal
  })
  const options = {
    kubeRequest: async () => ({ status: 200, data: { items: [
      { status: { podIP: '10.21.0.2', conditions: [{ type: 'Ready', status: 'True' }] } },
    ] } }),
    fetchPod: async () => ({ status: 200, json: async () => ({}) }),
  }
  await proxyJob('a'.repeat(64), 'control', { action: { kind: 'submit_credential' } }, options)
  await proxyJob('a'.repeat(64), 'control', { action: { kind: 'resume' } }, options)
  assert.deepEqual(timeouts, [30_000, 16_000])
})

test('el cierre distingue el guardado fallido de un error al cerrar Chromium', async t => {
  const warn = t.mock.method(console, 'warn', () => {})
  const secret = 'https://private.example?token=secret'
  const saveFailure = Object.assign(new Error(secret), { response: { status: 431, data: 'private body' } })
  const closeFailure = new Error(secret)
  const session = new FullSession({ user: 'test', artifacts: { save: async () => { throw saveFailure } } })
  session.context = { storageState: async () => ({}) }
  await assert.rejects(session.close(), saveFailure)
  const closing = new FullSession({ user: 'test' })
  closing.browser = { close: async () => { throw closeFailure } }
  await assert.rejects(closing.close(), closeFailure)
  assert.deepEqual(warn.mock.calls.map(call => call.arguments), [
    [JSON.stringify({ stage: 'persist_profile', status: 431, category: 'http' })],
    [JSON.stringify({ stage: 'close', category: 'unexpected' })],
  ])
})

async function until(read, check) {
  for (let i = 0; i < 50; i++) {
    const value = await read()
    if (check(value)) return value
    await delay(100)
  }
  throw Error('No se observó el estado esperado.')
}
function action(session, actor, kind, args = {}) {
  return session.action(actor, { kind, revision: session.view().revision, ...args })
}
function ref(tree, text) {
  return Number(tree.match(new RegExp(text + ' \\[ref=(\\d+)\\]'))?.[1])
}

test('la tarjeta sobrevive a la inactividad y FULL recupera un formulario sin ampliar el destino', async t => {
  const work = await mkdtemp('/tmp/nexo-credential-recovery-')
  const origin = 'https://www.endesaclientes.com', recipientOrigin = 'https://accounts.enel.com'
  const url = origin + '/login.html'
  let loads = 0, posts = 0
  const session = new FullSession({ id: 'recovery', user: 'owner', work, sandbox: false,
    artifacts: { load: async () => { loads++; return { cookies: [], origins: [] } }, save: async () => {} },
    fetcher: async (_url, request) => {
      if (request.method === 'POST') posts++
      return html('<form method="post" action="' + recipientOrigin + '/login">' +
        '<input name="pass" aria-label="Clave" type="password"><button>Entrar</button></form>')
    } })
  t.after(async () => { await session.close(); await rm(work, { recursive: true, force: true }) })
  await session.open(url)
  await assert.rejects(action(session, 'user', 'recover_credential', { url, origin, recipientOrigin: origin }), { status: 422 })
  assert.equal(session.view().credential, undefined)
  session.idle = 700
  const recovered = await action(session, 'user', 'recover_credential', { url, origin, recipientOrigin })
  await delay(800)
  assert.equal(recovered.credential.recipientOrigin, recipientOrigin)
  assert.equal(session.view().credential?.id, recovered.credential.id)
  assert.equal(loads, 1)
  assert.equal(posts, 0)
})

test('el plazo de aprobación no se corta por inactividad de FULL', async t => {
  const work = await mkdtemp('/tmp/nexo-approval-idle-')
  const session = new FullSession({ id: 'approval-idle', user: 'owner', work, sandbox: false,
    fetcher: async () => html('<h1>Inicio</h1>') })
  t.after(async () => { await session.close(); await rm(work, { recursive: true, force: true }) })
  await session.open(site)
  session.idle = 700
  await action(session, 'agent', 'press', { key: 'Enter' })
  const waiting = session.view().approval
  assert.ok(waiting)
  await delay(800)
  assert.equal(session.view().approval?.id, waiting.id)
  await action(session, 'user', 'decision', { id: waiting.id, choice: 'reject' })
  assert.equal(session.view().approval, undefined)
})

test('FULL devuelve el control tras un conflicto de generación sin sobrescribir el perfil', async t => {
  const work = await mkdtemp('/tmp/nexo-profile-conflict-')
  let saves = 0
  let status = 403
  const session = new FullSession({ id: 'profile-conflict', user: 'owner', work, sandbox: false,
    artifacts: { load: async () => undefined, save: async () => {
      saves++
      throw Object.assign(new Error('No se pudo guardar el perfil.'), { status })
    } },
    fetcher: async () => html('<h1>Inicio</h1>') })
  t.after(async () => { await session.close({ save: false }); await rm(work, { recursive: true, force: true }) })
  await session.open(site)
  await action(session, 'user', 'take')
  await action(session, 'user', 'navigate', { url: site + 'cuenta' })
  await session.page.waitForURL(site + 'cuenta')
  await assert.rejects(action(session, 'user', 'resume'), { status: 403 })
  assert.equal(session.view().phase, 'manual')
  status = 412
  const resumed = await action(session, 'user', 'resume')
  assert.equal(resumed.phase, 'agent')
  assert.equal(resumed.manualControl, false)
  assert.equal(session.page.url(), site + 'cuenta')
  assert.match((await session.observe()).tree, /Inicio/)
  assert.equal(saves, 2)
})

test('un timeout de captura no cierra FULL ni impide observar; el visor recupera el primer fotograma', async t => {
  const work = await mkdtemp('/tmp/nexo-test-screenshot-timeout-')
  const session = new FullSession({ id: 'screenshot-timeout', user: 'owner', work, sandbox: false,
    fetcher: async () => html('<title>Inicio</title><h1>Área de clientes</h1>') })
  t.after(async () => { await session.close(); await rm(work, { recursive: true, force: true }) })
  let attempts = 0
  const addTab = session.addTab.bind(session)
  t.mock.method(session, 'addTab', page => {
    addTab(page)
    const screenshot = page.screenshot.bind(page)
    t.mock.method(page, 'screenshot', async options => {
      if (++attempts <= 2) throw new errors.TimeoutError('Tiempo agotado en la captura')
      return screenshot(options)
    })
  })
  const opened = await session.open(site)
  assert.equal(opened.phase, 'agent')
  assert.equal(opened.jpeg, undefined)
  assert.match((await session.observe()).tree, /Área de clientes/)
  assert.equal(session.page.isClosed(), false)
  assert.equal(session.view().jpeg, undefined)
  const recovered = await until(() => session.view(), frame => !!frame.jpeg)
  assert.equal(recovered.url, site)
})

test('Chromium pulsa el formulario autorizado, verifica el destino y mantiene la sesión sin revelar la contraseña', async t => {
  const work = await mkdtemp('/tmp/nexo-test-credentials-')
  const password = 'valor-ficticio-de-prueba', inputs = '<input name="user" autocomplete="username" aria-label="Usuario">' +
    '<input name="password" type="password" aria-label="Contraseña"><input name="csrf" type="hidden" value="fixture"><button>Entrar</button>'
  let saved
  const requests = []
  const loginSession = id => new FullSession({ id, user: 'a', work, sandbox: false,
    artifacts: { load: async () => saved, save: async (_uid, state) => { saved = state } }, fetcher: async (url, options) => {
      requests.push([url.href, options.method, options.body?.toString()])
      if (options.method === 'POST') {
        if (options.body.toString() !== 'user=alice&password=' + password + '&csrf=fixture&trusted=yes')
          return { status: 403, headers: {}, body: '' }
        return { status: 303, headers: { location: '/secure', 'set-cookie': 'session=fixture; Secure; Path=/' },
          body: '<h1>Respuesta intermedia: ' + password + '</h1>' }
      }
      if (options.headers.cookie === 'session=fixture') return html('<title>Zona segura</title><h1>Sesión iniciada</h1>' +
        (url.pathname === '/secure' ? '<p>' + password + '</p>' : ''))
      return html('<form action="https://other.example/login" method="post">' + inputs + '</form>' +
        '<form action="/login" method="post">' + inputs.replace('Contraseña', 'Contraseña del sitio') +
        '<input type="hidden" name="trusted" value="no"></form><script>' +
        'document.forms[1].querySelector("button").onclick = e => { document.forms[1].trusted.value = e.isTrusted ? "yes" : "no" };' +
        '</script>')
    } })
  const session = loginSession('credential'), next = loginSession('credential-followup')
  t.after(async () => { await session.close(); await next.close(); await rm(work, { recursive: true, force: true }) })
  await session.open(site)
  const { tree } = await session.observe()
  const pending = await action(session, 'agent', 'request_credential', { ref: ref(tree, 'Contraseña del sitio') })
  const { id, origin, publicKey: encoded } = pending.credential
  assert.equal(origin, new URL(site).origin)
  assert.equal(pending.phase, 'manual')
  assert.equal(pending.jpeg, undefined)
  assert.equal((await session.observe()).tree, undefined)
  assert.equal(requests.filter(([, method]) => method === 'POST').length, 0)
  const { privateKey, publicKey } = generateKeyPairSync('x25519')
  const key = diffieHellman({ privateKey, publicKey: createPublicKey({ key: Buffer.from(encoded, 'base64url'), type: 'spki', format: 'der' }) })
  const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(JSON.stringify([id, origin])))
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify({ username: 'alice', password })), cipher.final()]).toString('base64')
  const box = { ciphertext, nonce: nonce.toString('base64'), tag: cipher.getAuthTag().toString('base64'),
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url') }
  await assert.rejects(action(session, 'agent', 'submit_credential', { id, origin, box }), { status: 409 })
  await assert.rejects(action(session, 'user', 'submit_credential', { id, origin: 'https://other.example', box }), { status: 422 })
  const page = session.page
  const originalScreenshot = page.screenshot.bind(page)
  let matchedSecretMask = false
  const screenshot = t.mock.method(page, 'screenshot', async options => {
    matchedSecretMask ||= await options.mask.at(-1).count() > 0
    return originalScreenshot(options)
  })
  const done = await action(session, 'user', 'submit_credential', { id, origin, box })
  assert.equal(done.phase, 'agent')
  assert.equal(done.url, site + 'secure')
  assert.equal(done.title, 'Zona segura')
  assert.equal(session.page.isClosed(), false)
  assert.ok(done.jpeg)
  assert.equal(matchedSecretMask, true)
  assert.ok(!JSON.stringify(done).includes(password))
  const observation = await session.observe()
  assert.match(observation.tree, /Sesión iniciada/)
  assert.match(observation.tree, /••••/)
  assert.ok(!JSON.stringify(observation).includes(password))
  assert.deepEqual(session.redactCredentialText(['Resultado: ' + password, 'Sin cambio']), ['Resultado: ••••', 'Sin cambio'])
  await page.evaluate(secret => {
    const host = document.body.appendChild(document.createElement('div'))
    host.attachShadow({ mode: 'closed' }).textContent = secret
  }, password)
  const before = screenshot.mock.callCount()
  await session.capture(true)
  assert.equal(screenshot.mock.callCount(), before)
  assert.ok(session.view().jpeg)
  assert.equal(session.view().jpeg, done.jpeg)
  assert.equal(session.view().frameSequence, done.frameSequence)
  assert.equal((await action(session, 'user', 'take')).phase, 'manual')
  await action(session, 'user', 'navigate', { url: site + 'account' })
  await page.waitForURL(site + 'account')
  assert.equal(page.url(), site + 'account')
  await session.capture(true)
  await until(() => session.view(), view => view.url === site + 'account')
  assert.equal(session.view().url, site + 'account')
  assert.equal(page.isClosed(), false)
  assert.equal((await action(session, 'user', 'close')).phase, 'finished')
  assert.equal(page.isClosed(), true)
  await session.close()
  assert.ok(saved.cookies.some(cookie => cookie.name === 'session' && cookie.value === 'fixture'))
  assert.deepEqual(requests.filter(([, method]) => method === 'POST'), [[site + 'login', 'POST', 'user=alice&password=' + password + '&csrf=fixture&trusted=yes']])
  assert.equal(requests.some(([url]) => url.startsWith('https://other.example')), false)
  await next.open(site)
  const authenticated = await next.observe()
  assert.match(authenticated.tree, /Sesión iniciada/)
  assert.ok(!JSON.stringify(authenticated).includes(password))
})

for (const mode of ['navegación autorizada', 'XHR autorizado', 'preparación por JS', 'retorno SAML por POST', 'resultado tardío con contraseña oculta', 'resultado incierto', 'vuelta al login sin formulario']) test('SSO de Endesa con fixture aislado: ' + mode, async t => {
  const xhr = mode === 'XHR autorizado'
  const prepares = mode === 'preparación por JS'
  const uncertain = mode === 'resultado incierto'
  const loginAgain = mode === 'vuelta al login sin formulario'
  const late = mode === 'resultado tardío con contraseña oculta'
  const saml = late || mode === 'retorno SAML por POST'
  const info = t.mock.method(console, 'info', () => {})
  const work = await mkdtemp('/tmp/nexo-test-sso-')
  const origin = 'https://www.endesaclientes.com', recipientOrigin = 'https://accounts.enel.com'
  const other = 'https://other.example'
  const source = origin + '/login.html', target = recipientOrigin + '/login', callback = origin + '/callback', posts = []
  const resources = []
  let sent = false
  const session = new FullSession({ id: 'sso', user: 'test', work, sandbox: false,
    fetcher: async (url, options) => {
      if (options.method === 'POST') {
        posts.push([url.href, options.body.toString()])
        if (saml && url.href === target) return html(`<title>Volviendo</title>
          <form method="post" action="${callback}"><input type="hidden" name="SAMLResponse" value="YWJj">
          <input type="hidden" name="RelayState" value="fixture"></form>
          <script>fetch('${other}/before-return').catch(() => {})
          setTimeout(() => document.forms[0].submit(), 250)</script>`)
        if (saml && url.href === callback) return redirect(origin + '/secure')
        if (loginAgain) { sent = true; return redirect(source + '?error=1') }
        if (uncertain) return { ...html('ok'), headers: { 'access-control-allow-origin': origin } }
        return xhr ? { ...html('ok'), headers: { 'access-control-allow-origin': origin } } : redirect(recipientOrigin + '/secure')
      }
      if (url.href === recipientOrigin + '/secure') return html('<title>Zona segura</title>')
      if (saml && url.href === origin + '/secure') return html(`<title>Zona segura</title>
        <script src="${other}/account.js"></script><h1 style="background:lime;width:100px">Cuenta</h1>
        <p role="alert">Aviso de la cuenta</p><input type="password" style="display:none"><input type="password" style="opacity:0">
        ${late ? `<iframe hidden srcdoc="<input type=password>"></iframe>
          <script>setInterval(() => document.body.append(document.createElement('span')), 40)</script>` : ''}
        <iframe src="${other}/widget"></iframe>`)
      if (saml && url.origin === other) {
        resources.push(url.pathname)
        if (url.pathname === '/account.js') {
          await delay(late ? 8500 : 5300)
          return { status: 200, headers: { 'content-type': 'text/javascript' },
            body: "fetch('/account-data').then(r => r.text()).then(value => document.documentElement.dataset.account = value)" }
        }
        return html('<body style="background:magenta">sso-ficticio</body>')
      }
      if (saml && url.pathname === '/account-data') { resources.push(url.pathname); return html('Cargada') }
      if (loginAgain && sent && url.href === source + '?error=1') return html('<title>Inténtalo de nuevo</title>')
      if (url.href === origin + '/redirect') return redirect(recipientOrigin + '/secure')
      if (url.href === origin + '/ticket') return html('ticket')
      return html('<form method="post" action="' + target + '">' +
        (prepares ? '<input name="username" autocomplete="username"><input type="hidden" name="sso" value="">' : '') +
        '<input type="password" name="password" aria-label="Contraseña"><button>Acceder</button></form>' +
        (prepares ? `<script>
          const form = document.querySelector('form')
          let ticket
          form.username.onfocus = () => {
            form.sso.value = 'pendiente'
            ticket = fetch('/ticket').then(response => response.text())
          }
          form.addEventListener('submit', async event => {
            event.preventDefault()
            form.sso.value = await ticket
            await fetch('/prepare', { method: 'POST', body: new URLSearchParams({ username: form.username.value }) }).catch(() => {})
            document.body.hidden = true
            HTMLFormElement.prototype.submit.call(form)
          })
        </script>` : xhr || uncertain ? `<script>
          const form = document.querySelector('form')
          form.addEventListener('submit', async event => {
            event.preventDefault()
            const body = new URLSearchParams(new FormData(form))
            await fetch('${other}/login', { method: 'POST', body }).catch(() => {})
            const result = await fetch(form.action, { method: 'POST', body })
            if (result.ok && ${xhr}) { form.remove(); history.pushState({}, '', '/secure'); document.title = 'Zona segura' }
          })
        </script>` : ''))
    } })
  t.after(async () => { await session.close(); await rm(work, { recursive: true, force: true }) })
  await session.open(source)
  assert.equal(await session.page.evaluate(() => fetch('/redirect').then(() => false, () => true)), true)
  const { tree } = await session.observe()
  const { credential } = await action(session, 'agent', 'request_credential', { ref: ref(tree, 'Contraseña') })
  assert.equal(credential.origin, origin)
  assert.equal(credential.recipientOrigin, recipientOrigin)
  const { id, publicKey: encoded } = credential
  const { privateKey, publicKey } = generateKeyPairSync('x25519')
  const key = diffieHellman({ privateKey, publicKey: createPublicKey({ key: Buffer.from(encoded, 'base64url'), type: 'spki', format: 'der' }) })
  const box = origins => {
    const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, nonce)
    cipher.setAAD(Buffer.from(JSON.stringify([id, ...origins])))
    return { ciphertext: Buffer.concat([cipher.update(JSON.stringify({ password: 'sso-ficticio',
      ...(prepares ? { username: 'usuario-ficticio' } : {}) })), cipher.final()]).toString('base64'),
      nonce: nonce.toString('base64'), tag: cipher.getAuthTag().toString('base64'),
      publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url') }
  }
  await assert.rejects(action(session, 'agent', 'submit_credential',
    { id, origin, recipientOrigin, box: box([origin, recipientOrigin]) }), { status: 409 })
  await assert.rejects(action(session, 'user', 'submit_credential',
    { id, origin, recipientOrigin: other, box: box([origin, other]) }), { status: 422 })
  await assert.rejects(action(session, 'user', 'submit_credential',
    { id, origin, recipientOrigin, box: box([origin]) }), { status: 422 })
  assert.deepEqual(posts, [])
  let done = await action(session, 'user', 'submit_credential', { id, origin, recipientOrigin, box: box([origin, recipientOrigin]) })
  if (late) {
    assert.deepEqual(done.credentialResult, { id, summary: 'El sitio recibió el envío. Sigo comprobando el acceso.' })
    assert.equal(done.verifyingLogin, true)
    assert.equal(done.reason, undefined)
    assert.ok(done.frameSequence > 0)
    const revision = done.revision
    done = await until(() => session.view(), frame => frame.credentialResult?.summary.includes('ya no muestra') &&
      frame.title === 'Zona segura' && !!frame.jpeg)
    assert.ok(done.revision > revision)
    assert.equal(done.credentialResult.id, id)
    assert.equal(done.verifyingLogin, undefined)
    assert.equal(done.reason, undefined)
  }
  assert.equal(done.url, xhr || saml ? origin + '/secure' : uncertain || loginAgain ? source : recipientOrigin + '/secure')
  if (!uncertain && !loginAgain) assert.equal(done.title, 'Zona segura')
  assert.equal(done.credential, undefined)
  assert.equal(done.phase, uncertain || loginAgain ? 'manual' : 'agent')
  if (loginAgain) assert.match(done.summary, /no completó la navegación/)
  if (uncertain) {
    assert.match(done.summary, /No he podido verificar/)
    await assert.rejects(action(session, 'agent', 'request_credential', { ref: ref(tree, 'Contraseña') }), { status: 409 })
  }
  assert.deepEqual(posts, prepares
    ? [[target, 'username=usuario-ficticio&sso=ticket&password=sso-ficticio']]
    : saml ? [[target, 'password=sso-ficticio'], [callback, 'SAMLResponse=YWJj&RelayState=fixture']]
      : [[target, 'password=sso-ficticio']])
  if (saml) {
    assert.match(done.summary, /ya no muestra el formulario/)
    const events = info.mock.calls.map(call => JSON.parse(call.arguments[0]))
    assert.equal(events.some(event => event.stage === 'saml_return'), true)
    assert.deepEqual(events.find(event => event.stage === 'credential_scope'), {
      event: 'browser.credential_submit', stage: 'credential_scope', outcome: 'released_on_commit',
    })
    assert.deepEqual(events.find(event => event.stage === (late ? 'verify_late' : 'verify')), {
      event: 'browser.credential_submit', stage: late ? 'verify_late' : 'verify', outcome: 'form_gone', passwordField: false, loginPage: false,
    })
    await session.page.waitForFunction(() => document.documentElement.dataset.account === 'Cargada')
    assert.deepEqual(resources.sort(), ['/account-data', '/account.js', '/widget'])
    assert.ok(!JSON.stringify(done).includes('YWJj'))
    const reader = await session.browser.newPage()
    try {
      assert.deepEqual(await reader.evaluate(async jpeg => {
        const image = new Image()
        image.src = 'data:image/jpeg;base64,' + jpeg
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        const ctx = canvas.getContext('2d')
        ctx.drawImage(image, 0, 0)
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
        let pageVisible = false, iframeVisible = false
        for (let i = 0; i < data.length; i += 4) {
          const [r, g, b] = data.subarray(i, i + 3)
          pageVisible ||= r < 50 && g > 200 && b < 50
          iframeVisible ||= r > 200 && g < 50 && b > 200
        }
        return { pageVisible, iframeVisible }
      }, done.jpeg), { pageVisible: true, iframeVisible: false })
    } finally { await reader.close() }
  }
  if (prepares) {
    const trace = info.mock.calls.map(call => JSON.parse(call.arguments[0]))
      .filter(entry => entry.event === 'browser.credential_submit')
    assert.deepEqual(trace.map(entry => entry.stage).sort(),
      ['click_dispatched', 'filled', 'post', 'verify'])
    assert.ok(!JSON.stringify(trace).includes('ficticio'))
  }
  assert.equal(await session.page.evaluate(url => fetch(url).then(() => false, () => true), origin + '/redirect'), true)
})

test('el árbol conserva una referencia accionable al acceso de cuenta tras contenido extenso', async t => {
  const work = await mkdtemp('/tmp/nexo-test-account-link-')
  const session = new FullSession({ id: 'account-link', user: 'test', work, sandbox: false,
    fetcher: async url => html(url.pathname === '/login' ? '<h1>Acceso</h1>' :
      '<main>' + '<p>' + ('<a href="/producto">Producto ' + 'x'.repeat(150) + '</a></p><p>').repeat(110) +
      '</p></main><header style="position:fixed;top:0"><a href="/login">Área cliente</a></header>') })
  t.after(async () => { await session.close(); await rm(work, { recursive: true, force: true }) })
  await session.open(site)
  const { tree } = await session.observe()
  assert.ok(tree.length < 10_000)
  await action(session, 'agent', 'click', { ref: ref(tree, 'Área cliente') })
  const { approval } = session.view()
  assert.equal(approval.target, site + 'login')
  await action(session, 'user', 'decision', { id: approval.id, choice: 'approve' })
  await until(() => session.page.url(), url => url === site + 'login')
})

test('la reserva del árbol conserva un acceso que empieza con letra acentuada', async t => {
  const work = await mkdtemp('/tmp/nexo-test-accented-account-link-')
  const session = new FullSession({ id: 'accented-account-link', user: 'test', work, sandbox: false,
    fetcher: async url => html(url.pathname === '/login' ? '<h1>Acceso</h1>' :
      '<main>' + ('<a href="/producto">Producto ' + 'x'.repeat(150) + '</a>').repeat(110) + '</main>' +
      '<header style="position:fixed;top:0">' + '<div role="group">'.repeat(10) +
      '<a href="/login" aria-label="Área de clientes">👤</a>' + '</div>'.repeat(10) + '</header>') })
  t.after(async () => { await session.close(); await rm(work, { recursive: true, force: true }) })
  await session.open(site)
  const { tree } = await session.observe()
  assert.ok(tree.length > 8000)
  assert.match(tree, /\nlink Área de clientes \[ref=\d+\]$/)
  await action(session, 'agent', 'click', { ref: ref(tree, 'Área de clientes') })
  const { approval } = session.view()
  assert.equal(approval.target, site + 'login')
  await action(session, 'user', 'decision', { id: approval.id, choice: 'approve' })
  await until(() => session.page.url(), url => url === site + 'login')
})

test('busca accesos y menús visibles en todo el árbol antes de relegar el registro', async t => {
  const work = await mkdtemp('/tmp/nexo-test-account-menu-')
  const session = new FullSession({ id: 'account-menu', user: 'test', work, sandbox: false,
    fetcher: async () => html('<a href="/registro">Registrarse en el Área Cliente</a>' +
      '<main>' + ('<a href="/producto">Producto ' + 'x'.repeat(150) + '</a>').repeat(110) + '</main>' +
      '<header style="position:fixed;top:0;background:white">' +
      '<a href="/invisible" style="opacity:0">Iniciar sesión</a>' +
      '<button aria-label="Menú" aria-expanded="false" onclick="this.setAttribute(\'aria-expanded\', \'true\'); ' +
      'document.getElementById(\'cuenta\').hidden = false">☰</button>' +
      '<a id="cuenta" href="/login" hidden>Área cliente</a></header>') })
  t.after(async () => { await session.close(); await rm(work, { recursive: true, force: true }) })
  await session.open(site)
  const before = await session.observe()
  assert.deepEqual(before.accountControls.map(({ kind, name, header }) => ({ kind, name, header })), [
    { kind: 'menu', name: 'Menú', header: true },
    { kind: 'registration', name: 'Registrarse en el Área Cliente', header: false },
  ])
  await action(session, 'agent', 'click', { ref: before.accountControls[0].ref })
  const { approval } = session.view()
  assert.equal(approval.label, 'Menú')
  await action(session, 'user', 'decision', { id: approval.id, choice: 'approve' })
  const after = await session.observe()
  assert.equal(after.accountControls[0].kind, 'access')
  assert.equal(after.accountControls[0].name, 'Área cliente')
  await action(session, 'agent', 'click', { ref: after.accountControls[0].ref })
  assert.equal(session.view().approval.target, site + 'login')
})

test('la captura protegida oculta pseudoelementos sin desplazar el enlace que pulsa el usuario', async t => {
  const work = await mkdtemp('/tmp/nexo-test-screenshot-pointer-')
  const session = new FullSession({ id: 'screenshot-pointer', user: 'test', work, sandbox: false, fetcher: async url =>
    url.pathname === '/logout' ? html('<h1>Sesión cerrada</h1>') : html(`<style>
      main::before { content: 'valor-ficticio'; display: block; height: 75px; background: magenta }
      a { display: block; width: 80px; height: 30px; background: lime; color: black }
    </style><main><a href="/logout">Logout</a></main>`) })
  t.after(async () => { await session.close(); await rm(work, { recursive: true, force: true }) })
  await session.open(site + 'secure')
  session.rememberCredential('valor-ficticio')
  await action(session, 'user', 'take')
  await session.capture(true)
  const view = session.view()
  assert.ok(view.jpeg)
  const reader = await session.browser.newPage()
  const { x, y, pseudoVisible } = await reader.evaluate(async jpeg => {
    const img = new Image()
    img.src = 'data:image/jpeg;base64,' + jpeg
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.width
    canvas.height = img.height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0)
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
    let left = Infinity, right = -1, top = Infinity, bottom = -1, pseudoVisible = false
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = data.subarray(i, i + 3)
      if (r > 200 && g < 50 && b > 200) pseudoVisible = true
      if (g <= 200 || r >= 50 || b >= 50) continue
      const x = (i / 4) % canvas.width, y = Math.floor(i / 4 / canvas.width)
      left = Math.min(left, x); right = Math.max(right, x)
      top = Math.min(top, y); bottom = Math.max(bottom, y)
    }
    return { x: Math.floor((left + right) / 2), y: Math.floor((top + bottom) / 2), pseudoVisible }
  }, view.jpeg)
  await reader.close()
  assert.equal(pseudoVisible, false)
  assert.ok(Number.isInteger(x) && Number.isInteger(y))
  const live = await session.page.getByRole('link', { name: 'Logout' }).boundingBox()
  assert.ok(x >= live.x && x < live.x + live.width && y >= live.y && y < live.y + live.height,
    'El centro visible debe corresponder al enlace en el DOM')
  const frame = await action(session, 'user', 'input', { event: 'click', x, y })
  assert.equal(frame.approval, undefined)
  await session.page.waitForURL(site + 'logout')
})

test('un fallo de captura protegida tras el logout no sustituye el último fotograma en vivo', async t => {
  const info = t.mock.method(console, 'info', () => {})
  const work = await mkdtemp('/tmp/nexo-test-logout-capture-')
  const session = new FullSession({ id: 'logout-capture', user: 'owner', work, sandbox: false,
    fetcher: async url => url.pathname === '/account' ? html('<a href="/home">Cerrar sesión</a>') :
      html('<h1>Portada</h1><div id="widget"></div>') })
  t.after(async () => { await session.close(); await rm(work, { recursive: true, force: true }) })
  await session.open(site + 'account')
  session.rememberCredential('valor-ficticio')
  await action(session, 'user', 'take')
  const box = await session.page.getByRole('link', { name: 'Cerrar sesión' }).boundingBox()
  await action(session, 'user', 'input', { event: 'click', x: Math.floor(box.x + 3), y: Math.floor(box.y + 3) })
  const live = await until(() => session.view(), frame => frame.url === site + 'home' && !!frame.jpeg)
  await session.page.locator('#widget').evaluate(widget => {
    widget.attachShadow({ mode: 'closed' }).textContent = 'Contenido que no se puede enmascarar'
  })
  await session.capture(true)
  assert.equal(session.view().frameSequence, live.frameSequence)
  assert.equal(session.view().jpeg, live.jpeg)
  assert.equal(session.view().url, site + 'home')
  assert.ok(info.mock.calls.some(({ arguments: [message] }) => message ===
    JSON.stringify({ event: 'browser.capture', outcome: 'closed_shadow' })))
  await session.page.locator('#widget').evaluate(widget => {
    widget.remove()
    document.querySelector('h1').textContent = 'Portada actualizada'
  })
  const next = await until(() => session.view(), frame => frame.frameSequence > live.frameSequence)
  assert.equal(next.url, site + 'home')
  assert.notEqual(next.jpeg, live.jpeg)
})

test('el clic manual se confirma y se ve el documento aunque sigan pendientes la fuente y el archivo', async t => {
  const work = await mkdtemp('/tmp/nexo-test-live-frame-')
  let fontRequested = false
  const font = Promise.withResolvers()
  const upload = Promise.withResolvers()
  const session = new FullSession({ id: 'live-frame', user: 'owner', work, sandbox: false,
    artifacts: { load: async () => undefined, save: async () => {},
      frame: async () => { await upload.promise; return 'gs://fixture/frame' } },
    fetcher: async url => {
      if (url.pathname === '/font.woff2') {
        fontRequested = true
        await font.promise
        return { status: 404, headers: {}, body: '' }
      }
      if (url.pathname === '/home') return html(`<style>
        @font-face { font-family: Slow; src: url(/font.woff2) } h1 { font-family: Slow, sans-serif }
      </style><h1>Portada</h1>`)
      return html('<a href="/home">Cerrar sesión</a>')
    } })
  t.after(async () => {
    font.resolve()
    upload.resolve()
    await session.close()
    await rm(work, { recursive: true, force: true })
  })
  await session.open(site)
  session.rememberCredential('valor-ficticio')
  await action(session, 'user', 'take')
  const capture = session.capture.bind(session)
  const inputCapture = Promise.withResolvers()
  const deferredCapture = t.mock.method(session, 'capture', () => inputCapture.promise)
  try {
    const box = await session.page.getByRole('link', { name: 'Cerrar sesión' }).boundingBox()
    const response = await Promise.race([
      action(session, 'user', 'input', { event: 'click', x: Math.floor(box.x + 3), y: Math.floor(box.y + 3) }),
      delay(2000).then(() => assert.fail('El clic no debe esperar la captura.')),
    ])
    assert.equal(response.phase, 'manual')
    assert.equal(response.approval, undefined)
  } finally { deferredCapture.mock.restore(); inputCapture.resolve() }
  await until(() => fontRequested, Boolean)
  await capture(true)
  const frame = await until(() => session.view(), view => view.url === site + 'home' && !!view.jpeg)
  assert.equal(await session.page.evaluate(() => document.fonts.status), 'loading')
  assert.equal(frame.reference, undefined)
  upload.resolve()
  const archived = await until(() => session.view(), view => !!view.reference)
  assert.equal(archived.frameSequence, frame.frameSequence)
  assert.equal(archived.jpeg, frame.jpeg)
})

test('Abrir dirección no espera la respuesta y el visor actualiza el esqueleto tras renderizar', async t => {
  const work = await mkdtemp('/tmp/nexo-test-manual-address-')
  const documentReady = Promise.withResolvers()
  const renderReady = Promise.withResolvers()
  const target = site + 'guide'
  const session = new FullSession({ id: 'manual-address', user: 'owner', work, sandbox: false,
    fetcher: async url => {
      if (url.href === target) {
        await documentReady.promise
        return html(`<h1>Cargando guía</h1><script>
          fetch('/ready').then(() => { document.querySelector('h1').textContent = 'Guía completa' })
        </script>`)
      }
      if (url.pathname === '/ready') {
        await renderReady.promise
        return html('')
      }
      return html('<h1>Inicio</h1>')
    } })
  t.after(async () => {
    documentReady.resolve()
    renderReady.resolve()
    await session.close()
    await rm(work, { recursive: true, force: true })
  })
  await session.open(site)
  session.rememberCredential('valor-ficticio')
  await action(session, 'user', 'take')
  await until(() => session.view(), view => view.url === site && !!view.jpeg)
  const accepted = await Promise.race([
    action(session, 'user', 'navigate', { url: target }),
    delay(2000).then(() => assert.fail('Abrir dirección no debe esperar el documento.')),
  ])
  assert.equal(accepted.phase, 'manual')
  assert.equal(accepted.url, site)
  assert.equal(accepted.navigationError, undefined)
  documentReady.resolve()
  const early = await until(() => session.view(), view => view.url === target && !!view.jpeg)
  await session.page.waitForLoadState('load')
  const screenshot = session.page.screenshot.bind(session.page)
  const timeouts = []
  t.mock.method(session.page, 'screenshot', async options => {
    timeouts.push(options.timeout)
    if (options.timeout < 6000) throw new errors.TimeoutError('Render tardío de prueba')
    if (timeouts.length === 2) return Buffer.from(early.jpeg, 'base64')
    return screenshot(options)
  })
  renderReady.resolve()
  await session.page.getByRole('heading', { name: 'Guía completa' }).waitFor()
  const final = await until(() => session.view(), view => view.frameSequence > early.frameSequence)
  assert.equal(final.url, target)
  assert.equal(final.revision, early.revision)
  assert.notEqual(final.jpeg, early.jpeg)
  assert.equal(final.approval, undefined)
  assert.deepEqual(timeouts.slice(0, 3), [3000, 6000, 6000])
})

test('FULL mantiene el reto OTP en la página viva y consume solo el sobre ligado a esa entrega', async t => {
  const work = await mkdtemp('/tmp/nexo-test-otp-')
  const otp = '654321', posted = [], captured = []
  let profile
  const session = new FullSession({ id: 'session', user: 'owner', work, sandbox: false,
    artifacts: { load: async () => undefined, frame: async () => captured.push(true),
      save: async (_uid, state) => { profile = state } },
    fetcher: async (url, { method, body, headers }) => {
      if (url.pathname === '/login') return { ...redirect('/challenge'), status: 303, headers: {
        location: '/challenge', 'set-cookie': 'challenge=fixture; Secure; Path=/',
      } }
      if (url.pathname === '/challenge') {
        assert.equal(headers.cookie, 'challenge=fixture')
        return html('<form action="/verify" method="post"><input type="hidden" name="csrf" value="fixture">' +
          '<input name="code" autocomplete="one-time-code"><button>Verificar</button></form>')
      }
      if (url.pathname === '/verify') {
        assert.equal(method, 'POST')
        posted.push(body.toString())
        const response = redirect('/account?code=' + otp)
        response.headers['set-cookie'] = [
          'signed-in=yes; Secure; HttpOnly; Path=/',
          'literal-percent=100%; Secure; Path=/',
          'non-utf8=%FF; Secure; Path=/',
          'reflected=' + otp + '; Secure; Path=/',
          'path-reflection=yes; Secure; Path=/' + otp,
          'encoded-reflection=yes; Secure; Path=/%36' + otp.slice(1),
          'mixed-attributes-reflection=%FF; Secure; Path=/%36' + otp.slice(1),
          'mixed-path-reflection=yes; Secure; Path=/%FF/%36' + otp.slice(1),
        ].join('\n')
        return { ...response, body: '<h1>' + otp + '</h1>' }
      }
      if (url.pathname === '/account') {
        assert.equal(url.search, '')
        if (!headers.cookie?.includes('signed-in=yes')) return { ...html('Sin acceso'), status: 401 }
        assert.doesNotMatch(headers.cookie, /reflected=/)
        return html('<title>Cuenta protegida</title><h1>Cuenta protegida</h1>')
      }
      return html('<form action="/login" method="post"><input name="password" type="password" aria-label="Clave"><button>Entrar</button></form>')
    } })
  t.after(async () => { await session.close({ save: false }); await rm(work, { recursive: true, force: true }) })
  const box = (publicKey, payload, aad) => {
    const sender = generateKeyPairSync('x25519')
    const key = diffieHellman({ privateKey: sender.privateKey,
      publicKey: createPublicKey({ key: Buffer.from(publicKey, 'base64url'), type: 'spki', format: 'der' }) })
    const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, nonce)
    cipher.setAAD(Buffer.from(JSON.stringify(aad)))
    return { publicKey: sender.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'), nonce: nonce.toString('base64'),
      ciphertext: Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final()]).toString('base64'), tag: cipher.getAuthTag().toString('base64') }
  }
  await session.open(site)
  const live = session.page
  await assert.rejects(action(session, 'agent', 'navigate', { url: site + 'account' }), { status: 502 })
  await action(session, 'agent', 'navigate', { url: site })
  const login = await action(session, 'agent', 'request_credential', { ref: ref((await session.observe()).tree, 'Clave') })
  const password = login.credential
  const trial = await action(session, 'user', 'submit_credential', { id: password.id, origin: password.origin,
    box: box(password.publicKey, { password: 'ficticia' }, [password.id, password.origin]) })
  const { id, origin, publicKey, fieldRef, expiresAt } = trial.credential
  assert.equal(session.page, live)
  assert.equal(session.page.url(), site + 'challenge')
  assert.equal(trial.phase, 'manual')
  const savedFrames = captured.length
  const screenshot = t.mock.method(live, 'screenshot', async () => assert.fail('No se debe capturar el reto'))
  await session.capture(true)
  const masked = await session.observe()
  for (const key of ['jpeg', 'reference', 'tree']) assert.equal(masked[key], undefined)
  const aad = [id, origin, 'owner', 'session', trial.revision, fieldRef, expiresAt, 'otp']
  const args = { id, origin, field: 'otp', fieldRef, box: box(publicKey, { otp }, aad) }
  await assert.rejects(action(session, 'agent', 'fillCredential', args), { status: 409 })
  for (const invalid of [{ origin: 'https://wrong.example' }, { fieldRef: 'wrong' }, { revision: trial.revision - 1 }])
    await assert.rejects(action(session, 'user', 'fillCredential', { ...args, ...invalid }), { status: 409 })
  for (const index of [2, 3]) {
    const wrong = [...aad]; wrong[index] = 'wrong'
    await assert.rejects(action(session, 'user', 'fillCredential', { ...args, box: box(publicKey, { otp }, wrong) }), { status: 422 })
  }
  const clock = t.mock.method(Date, 'now', () => expiresAt)
  await assert.rejects(action(session, 'user', 'fillCredential', args), { status: 409 })
  clock.mock.restore()
  assert.deepEqual(posted, [])
  assert.equal(captured.length, savedFrames)
  const result = await action(session, 'user', 'fillCredential', args)
  assert.equal(result.phase, 'agent')
  assert.equal(live.isClosed(), true)
  assert.notEqual(session.page, live)
  assert.equal(result.credential, undefined)
  assert.ok(!JSON.stringify(result).includes(otp))
  assert.deepEqual(posted, ['csrf=fixture&code=' + otp])
  assert.equal(screenshot.mock.callCount(), 0)
  await assert.rejects(action(session, 'user', 'fillCredential', args), { status: 409 })
  await action(session, 'agent', 'navigate', { url: site + 'account' })
  assert.match((await session.observe()).tree, /Cuenta protegida/)
  await session.close()
  assert.ok(profile.cookies.some(cookie => cookie.name === 'signed-in' && cookie.value === 'yes'))
  assert.equal(profile.cookies.find(cookie => cookie.name === 'literal-percent')?.value, '100%')
  assert.equal(profile.cookies.find(cookie => cookie.name === 'non-utf8')?.value, '%FF')
  assert.ok(!profile.cookies.some(cookie => cookie.name.endsWith('-reflection')))
  assert.ok(!JSON.stringify(profile).includes(otp))
})

test('Chromium ejecuta JS y autoriza el envío del formulario una sola vez', async () => {
  const work = await mkdtemp('/tmp/nexo-test-work-')
  const requests = []
  const session = new FullSession({ id: 'shop', user: 'a', work, sandbox: false,
    fetcher: async (url, options) => {
      requests.push([url.pathname, options.method, options.body?.toString()])
      if (url.pathname === '/start') return redirect(site)
      if (url.pathname === '/private') return redirect('https://169.254.169.254/')
      if (options.method === 'POST') return html('<title>Carrito</title><h1>Añadido al carrito</h1><form action="/pay" method="post"><button>Pagar 20 EUR</button></form>')
      return html('<title>Tienda</title><main></main><script>document.querySelector("main").innerHTML = \'<h1>Libro de prueba</h1><form action="/cart" method="post"><input name="product" value="Libro" type="hidden"><button>Añadir al carrito</button></form>\'</script>')
    } })
  try {
    await session.open(site + 'start')
    const observation = await session.observe()
    assert.equal(observation.title, 'Tienda')
    assert.match(observation.tree, /Libro de prueba/)
    assert.ok(observation.jpeg)
    let current = await action(session, 'agent', 'click', { ref: ref(observation.tree, 'Añadir al carrito') })
    assert.equal(current.phase, 'approval')
    const click = session.view().approval
    await assert.rejects(action(session, 'agent', 'decision', { id: click.id, choice: 'approve' }), { status: 409 })
    assert.equal(requests.filter(item => item[1] === 'POST').length, 0)
    current = await action(session, 'user', 'decision', { id: click.id, choice: 'approve' })
    assert.equal(current.approval, undefined)
    const cart = await until(() => session.observe(), view => /Añadido al carrito/.test(view.tree ?? ''))
    assert.deepEqual(requests.filter(item => item[1] === 'POST'), [['/cart', 'POST', 'product=Libro']])
    await action(session, 'agent', 'click', { ref: ref(cart.tree, 'Pagar 20 EUR') })
    assert.equal(session.view().approval.label, 'Pagar 20 EUR')
    await action(session, 'user', 'decision', { id: session.view().approval.id, choice: 'reject' })
    assert.equal(requests.some(([path]) => path === '/pay'), false)
    await assert.rejects(action(session, 'agent', 'navigate', { url: site + 'private' }))
    assert.equal(requests.filter(([path]) => path === '/').length, 1)
  } finally { await session.close(); await rm(work, { recursive: true, force: true }) }
})

test('Chromium espera el logout retenido del agente y el clic manual no crea una aprobación', async t => {
  const work = await mkdtemp('/tmp/nexo-test-logout-')
  const info = t.mock.method(console, 'info', () => {})
  let logouts = 0
  const session = new FullSession({ id: 'logout', user: 'owner', work, sandbox: false,
    fetcher: async url => {
      if (url.pathname === '/logout') {
        logouts++
        return redirect('/login')
      }
      if (url.pathname === '/secure') return html('<title>Zona segura</title><a href="/logout">Logout</a>')
      return html('<title>Login</title>')
    } })
  t.after(async () => { await session.close(); await rm(work, { recursive: true, force: true }) })
  await session.open(site + 'secure')
  const page = session.page
  const mouseClick = page.mouse.click.bind(page.mouse)
  const slowClick = t.mock.method(page.mouse, 'click', async (x, y) => {
    await delay(550)
    await mouseClick(x, y)
    await page.waitForURL(site + 'login')
  })
  await action(session, 'agent', 'click', { ref: ref((await session.observe()).tree, 'Logout') })
  const request = session.view()
  assert.equal(request.phase, 'approval')
  assert.equal(logouts, 0)
  await action(session, 'user', 'take')
  const approved = await action(session, 'user', 'decision', { id: request.approval.id, choice: 'approve' })
  assert.equal(approved.phase, 'manual')
  assert.equal(approved.approval, undefined)
  assert.equal(approved.url, site + 'login')
  assert.equal(logouts, 1)
  slowClick.mock.restore()
  await action(session, 'user', 'navigate', { url: site + 'secure' })
  await page.waitForURL(site + 'secure')
  info.mock.resetCalls()
  const box = await page.getByRole('link', { name: 'Logout' }).boundingBox()
  const manual = await action(session, 'user', 'input', { event: 'click', x: Math.floor(box.x + 3), y: Math.floor(box.y + 3) })
  assert.equal(manual.phase, 'manual')
  assert.equal(manual.approval, undefined)
  await page.waitForURL(site + 'login')
  assert.equal(logouts, 2)
  const traces = info.mock.calls.map(call => JSON.parse(call.arguments[0]))
  const origin = new URL(site).origin
  for (const trace of [
    { outcome: 'click', x: Math.floor(box.x + 3), y: Math.floor(box.y + 3), hit: 'link' },
    { outcome: 'click_dispatched' }, { outcome: 'response', status: 302 },
    { outcome: 'response', status: 200 }, { outcome: 'committed' },
  ]) assert.deepEqual(traces.find(entry => Object.entries(trace).every(([key, value]) => entry[key] === value)),
    { event: 'browser.manual_navigation', ...trace, origin })

  await action(session, 'user', 'navigate', { url: site + 'secure' })
  await page.waitForURL(site + 'secure')
  await action(session, 'user', 'resume')
  await action(session, 'agent', 'click', { ref: ref((await session.observe()).tree, 'Logout') })
  const changed = session.view()
  await page.getByRole('link', { name: 'Logout' }).evaluate(link => { link.href = '/login' })
  await assert.rejects(action(session, 'user', 'decision', { id: changed.approval.id, choice: 'approve' }), { status: 409 })
  assert.equal(logouts, 2)
})

test('el clic manual inicia una cadena de logout nueva y omite los documentos de redirección vacíos', async t => {
  const work = await mkdtemp('/tmp/nexo-test-logout-sso-')
  const identity = 'https://identity.example/'
  const requests = []
  let release
  const finalDocument = new Promise(resolve => { release = resolve })
  const session = new FullSession({ id: 'logout-sso', user: 'owner', work, sandbox: false,
    fetcher: async ({ href, pathname }, { method, body }) => {
      requests.push([href, method])
      if (href === site) return html('<a href="/warm/0">Abrir cuenta</a>')
      if (pathname.startsWith('/warm/')) {
        const step = Number(pathname.split('/').at(-1))
        return redirect(step === 7 ? site + 'secure' : site + 'warm/' + (step + 1))
      }
      if (href === site + 'secure') return html('<h1>Cuenta</h1><a href="/logout">Cerrar sesión</a>')
      if (href === site + 'logout') return redirect(identity + 'slo')
      if (href === identity + 'slo') return html(`<form method="post" action="${site}logout-callback">
        <input type="hidden" name="SAMLResponse" value="fixture"></form><script>document.forms[0].submit()</script>`)
      if (href === site + 'logout-callback') {
        assert.equal(method, 'POST')
        assert.equal(body.toString(), 'SAMLResponse=fixture')
        return { ...redirect('/login'), status: 303 }
      }
      if (href === site + 'login') {
        await finalDocument
        return html('<title>Iniciar sesión</title><body style="background:lime"><h1>Iniciar sesión</h1></body>')
      }
      throw new Error('Petición inesperada.')
    } })
  t.after(async () => { release(); await session.close(); await rm(work, { recursive: true, force: true }) })
  await session.open(site)
  await action(session, 'user', 'take')
  const click = async name => {
    const box = await session.page.getByRole('link', { name }).boundingBox()
    return action(session, 'user', 'input', { event: 'click', x: Math.floor(box.x + 3), y: Math.floor(box.y + 3) })
  }
  await click('Abrir cuenta')
  await until(() => session.view(), view => view.url === site + 'secure')
  const clicked = await click('Cerrar sesión')
  assert.equal(clicked.approval, undefined)
  await until(() => requests.at(-1)?.[0], url => url === site + 'login')
  await session.capture(true)
  assert.notEqual(session.view().url, site + 'logout-callback')
  const sequence = session.view().frameSequence
  release()
  const frame = await until(() => session.view(), view => view.url === site + 'login' && !!view.jpeg)
  assert.ok(frame.frameSequence > sequence)
  assert.equal(frame.phase, 'manual')
  assert.equal(await session.page.title(), 'Iniciar sesión')
  const reader = await session.browser.newPage()
  try {
    assert.equal(await reader.evaluate(async jpeg => {
      const image = new Image()
      image.src = 'data:image/jpeg;base64,' + jpeg
      await image.decode()
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d')
      context.drawImage(image, 0, 0)
      const [r, g, b] = context.getImageData(200, 100, 1, 1).data
      return r < 30 && g > 220 && b < 30
    }, frame.jpeg), true)
  } finally { await reader.close() }
  assert.deepEqual(requests.slice(-4), [
    [site + 'logout', 'GET'], [identity + 'slo', 'GET'], [site + 'logout-callback', 'POST'], [site + 'login', 'GET'],
  ])
})

test('la autorización de sesión cubre enlaces del agente en el origen, no formularios ni otros orígenes, y se puede revocar', async () => {
  const work = await mkdtemp('/tmp/nexo-test-session-approval-')
  const calls = []
  const session = new FullSession({ id: 'session-policy', user: 'owner', work, sandbox: false,
    fetcher: async (url, options) => {
      calls.push([url.href, options.method])
      return { ...html('<label>Usuario <input name="user"></label><a href="/next">Siguiente</a>' +
        '<a href="https://login.example/">Otro origen</a><form action="/login" method="post" ' +
        'onsubmit="event.preventDefault(); fetch(this.action, { method: this.method }).catch(() => {})"><button>Acceder</button></form>'),
        headers: { 'content-type': 'text/html; charset=utf-8' } }
    } })
  const click = async name => action(session, 'agent', 'click', { ref: ref((await session.observe()).tree, name) })
  try {
    await session.open(site)
    await click('Siguiente')
    const first = session.view()
    assert.equal(first.approval.canApproveAll, true)
    assert.equal((await action(session, 'user', 'take')).manualControl, true)
    const box = await session.page.locator('input').boundingBox()
    await action(session, 'user', 'input', { event: 'click', x: Math.floor(box.x + 3), y: Math.floor(box.y + 3) })
    await action(session, 'user', 'input', { event: 'text', text: 'usuario-sintetico' })
    assert.equal(await session.page.locator('input').inputValue(), 'usuario-sintetico')
    assert.equal(calls.some(([url]) => url === 'https://login.example/'), false)
    await action(session, 'user', 'resume')
    assert.equal(session.view().manualControl, false)
    assert.equal(session.view().approval.id, first.approval.id)
    await action(session, 'user', 'take')
    assert.equal(session.view().revision, first.revision)
    assert.equal(session.view().approval.id, first.approval.id)
    await assert.rejects(action(session, 'agent', 'decision', { id: first.approval.id, choice: 'approve_all' }), { status: 409 })
    await action(session, 'user', 'decision', { id: first.approval.id, choice: 'approve_all' })
    await until(() => session.page.url(), url => url === site + 'next')
    await action(session, 'user', 'resume')
    await click('Siguiente')
    assert.equal(session.view().approval, undefined)
    await click('Otro origen')
    const foreign = session.view().approval
    assert.equal(foreign.canApproveAll, false)
    await assert.rejects(action(session, 'user', 'decision', { id: foreign.id, choice: 'approve_all' }), { status: 409 })
    await action(session, 'user', 'decision', { id: foreign.id, choice: 'reject' })
    await click('Acceder')
    assert.equal(session.view().approval.label, 'Acceder')
    await action(session, 'user', 'decision', { id: session.view().approval.id, choice: 'approve' })
    await until(() => calls, requests => requests.some(([url, method]) => url === site + 'login' && method === 'POST'))
    assert.equal(session.view().approval, undefined)
    await action(session, 'user', 'revoke_approval')
    assert.equal(session.view().sessionApproval, undefined)
    await click('Siguiente')
    assert.equal(session.view().approval.canApproveAll, true)
    await action(session, 'user', 'decision', { id: session.view().approval.id, choice: 'approve_all' })
    await session.close()
    assert.equal(session.view().sessionApproval, undefined)
  } finally { await session.close(); await rm(work, { recursive: true, force: true }) }
})

test('la inicialización y el clic autorizado permiten fetch y XHR; el beacon se bloquea sin tarjeta', async t => {
  const work = await mkdtemp('/tmp/nexo-test-telemetry-')
  const info = t.mock.method(console, 'info', () => {})
  const calls = []
  const session = new FullSession({ id: 'telemetry', user: 'owner', work, sandbox: false,
    fetcher: async (url, options) => {
      calls.push([url.href, options.method])
      if (url.pathname === '/inicio') return html('<button id="session-ready">Sesión preparada</button>')
      return html('<title>Inicio</title><img src="/banner.png">' +
        '<main></main><script>fetch("/inicio").then(r => r.text()).then(html => { document.querySelector("main").innerHTML = html }); ' +
        'const startup = new XMLHttpRequest(); startup.open("POST", "/sesion"); startup.send("inicio");</script>' +
        '<form action="/normal" onsubmit="event.preventDefault(); const xhr = new XMLHttpRequest(); ' +
        'xhr.open(\'POST\', this.action); xhr.send(\'normal\'); ' +
        'fetch(\'/telemetria-del-click\', { method: \'POST\', body: \'evento\' }).catch(() => {});"><button>Acceder</button></form>')
    } })
  try {
    await session.open(site)
    await session.page.getByRole('button', { name: 'Sesión preparada' }).waitFor()
    await until(() => calls, requests => requests.length === 4)
    assert.deepEqual(calls.slice().sort(), [[site, 'GET'], [site + 'banner.png', 'GET'], [site + 'inicio', 'GET'], [site + 'sesion', 'POST']])
    const observation = await session.observe()
    const background = session.page.waitForEvent('requestfailed', { predicate: request => request.url() === 'https://other.example/bf' })
    await session.page.evaluate(() => { navigator.sendBeacon('https://other.example/bf', 'evento') })
    await background
    const traces = info.mock.calls.map(call => JSON.parse(call.arguments[0]))
    assert.deepEqual(traces.find(entry => entry.origin === 'https://other.example'),
      { event: 'browser.request_blocked', type: 'ping', origin: 'https://other.example', reason: 'beacon' })
    assert.equal(session.view().approval, undefined)
    assert.equal(calls.length, 4)
    await action(session, 'agent', 'click', { ref: ref(observation.tree, 'Acceder') })
    const click = await until(() => session.view().approval, item => !!item)
    assert.equal(calls.length, 4)
    await action(session, 'user', 'decision', { id: click.id, choice: 'approve' })
    await until(() => calls, requests => requests.length === 6)
    assert.deepEqual(calls.slice(4).sort(), [[site + 'normal', 'POST'], [site + 'telemetria-del-click', 'POST']])
    assert.equal(session.view().approval, undefined)
  } finally { await session.close(); await rm(work, { recursive: true, force: true }) }
})

test('la observación indica que el campo está relleno sin exponer su valor', async () => {
  const work = await mkdtemp('/tmp/nexo-test-filled-')
  const session = new FullSession({ id: 'form', user: 'a', work, sandbox: false,
    fetcher: async () => html('<label>Nombre <input name="name"></label>') })
  try {
    await session.open(site)
    const before = await session.observe()
    assert.doesNotMatch(before.tree, /campo relleno/)
    await action(session, 'agent', 'type', { ref: ref(before.tree, 'textbox Nombre'), text: 'Alba Ejemplo' })
    const after = await session.observe()
    assert.match(after.tree, /Nombre \[ref=\d+\] \[campo relleno; valor oculto\]/)
    assert.doesNotMatch(after.tree, /Alba Ejemplo/)
  } finally { await session.close(); await rm(work, { recursive: true, force: true }) }
})

test('el perfil conserva el login entre misiones y el agente no observa el control manual', async () => {
  const profiles = new Map()
  const work = await mkdtemp('/tmp/nexo-test-profile-')
  const artifacts = { load: uid => profiles.get(uid), save: (uid, state) => profiles.set(uid, state) }
  const fetcher = async (_url, options) => {
    if (options.method === 'POST') {
      assert.match(options.body.toString(), /credential=ficticia/)
      return { ...html('<title>Cuenta privada</title><h1>Cuenta privada</h1>'),
        headers: { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'signed-in=yes; Path=/; Secure; HttpOnly' } }
    }
    return options.headers.cookie?.includes('signed-in=yes') ? html('<title>Cuenta privada</title><h1>Cuenta privada</h1>') :
      html('<title>Inicio de sesión</title><form method="post" action="/login"><label>Contraseña<input type="password" name="credential"></label><button>Iniciar sesión</button></form>')
  }
  const create = (id, user) => new FullSession({ id, user, work, sandbox: false, artifacts, fetcher })
  const first = create('first', 'a'), second = create('second', 'a'), other = create('other', 'b')
  try {
    await first.open(site)
    await action(first, 'agent', 'request_user', { reason: 'Inicia sesión para continuar.' })
    assert.equal(first.view().phase, 'manual')
    const hidden = await first.observe()
    assert.equal(hidden.jpeg, undefined)
    assert.equal(hidden.tree, undefined)
    await assert.rejects(action(first, 'agent', 'navigate', { url: site }), { status: 409 })
    await action(first, 'user', 'input', { event: 'click', x: 90, y: 16 })
    await action(first, 'user', 'input', { event: 'text', text: 'ficticia' })
    const frame = await action(first, 'user', 'input', { event: 'key', key: 'Enter' })
    assert.equal(frame.phase, 'manual')
    assert.equal(frame.approval, undefined)
    assert.equal(JSON.stringify(frame).includes('ficticia'), false)
    await until(() => first.page.url(), url => url === site + 'login')
    assert.equal(first.view().approval, undefined)
    await action(first, 'user', 'resume')
    await first.close()
    assert.equal((await second.open(site)).title, 'Cuenta privada')
    assert.equal((await other.open(site)).title, 'Inicio de sesión')
  } finally {
    await Promise.all([first.close(), second.close(), other.close()])
    await rm(work, { recursive: true, force: true })
  }
})

test('destinos bloqueados, cuotas y aislamiento del Job por sesión', () => {
  const blocked = new Set(['*.corp.example'])
  for (const url of ['https://169.254.169.254/', 'http://example.com/', 'https://localhost/', 'https://thing.cluster.local/',
    'https://x.corp.example/', 'https://[::1]/']) assert.throws(() => publicTarget(url, blocked), { status: 403 })
  const budget = new BrowserBudget()
  for (let i = 0; i < 2000; i++) budget.chargeRequest()
  assert.throws(() => budget.chargeRequest(), { status: 429 })
  assert.throws(() => budget.chargeBytes(200 * 1024 * 1024 + 1), { status: 429 })
  const { spec } = job('1'.repeat(64), 'user', { NEXO_BROWSER_IMAGE: 'image' })
  assert.equal(spec.template.spec.serviceAccountName, 'nexo-agente-browser-session')
  assert.equal(spec.template.spec.automountServiceAccountToken, false)
  assert.deepEqual(spec.template.spec.containers[0].resources.limits, { cpu: '1', memory: '2Gi', 'ephemeral-storage': '1Gi' })
})

test('el Job del broker usa solo la identidad y las entradas admitidas para una sesión', () => {
  const id = '1'.repeat(64)
  const task = job(id, 'user', {
    NEXO_BROWSER_IMAGE: 'image',
    NEXO_BROWSER_BUCKET: 'nexo-agente-browser-mov-dev19',
    NEXO_BROWSER_KMS_RING: 'projects/mov-dev19/locations/europe-west1/keyRings/nexo-agente-browser',
    NEXO_BROWSER_WIF_AUDIENCE: 'nexo-agente-browser-sts',
    NEXO_BROWSER_HMAC_KEY: 'no debe salir del broker',
  })
  const pod = task.spec.template.spec
  assert.deepEqual(task.spec.template.metadata.labels, {
    'app.kubernetes.io/name': 'nexo-agente-browser-session',
    'nexo-session': 'browser-' + id.slice(0, 48),
  })
  assert.deepEqual(pod.volumes.map(({ name, ...source }) => [name, Object.keys(source)]), [
    ['tmp', ['emptyDir']], ['work', ['emptyDir']], ['identity', ['projected']], ['wif-config', ['configMap']],
  ])
  assert.deepEqual(pod.volumes[2].projected.sources, [
    { serviceAccountToken: { path: 'token', audience: 'nexo-agente-browser-sts', expirationSeconds: 3600 } },
  ])
  assert.deepEqual(pod.containers[0].env.map(item => item.name), [
    'NEXO_BROWSER_MODE', 'NEXO_BROWSER_SESSION', 'NEXO_BROWSER_UID', 'NEXO_BROWSER_BUCKET', 'NEXO_BROWSER_KMS_RING',
    'GOOGLE_APPLICATION_CREDENTIALS', 'NEXO_BROWSER_BLOCKED',
  ])
  assert.ok(pod.containers[0].env.every(item => typeof item.value === 'string' && !('valueFrom' in item)))
})
