import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formNotification } from '../projects/form-notification.mjs'
import { publicRelay } from '../projects/public-relay.mjs'
import { verifyEnterpriseCaptcha } from '../projects/publication.mjs'
import { publicSites } from '../projects/http.mjs'
import { siteServer } from '../projects/site-server.mjs'

test('IAM publica la configuración sin clave de API ni acceso a credenciales al cargarla', async () => {
  const env = { NEXO_COLLECTION_PREFIX: 'agente_test_', NEXO_PROJECT_BUILDS_BUCKET: 'builds', NEXO_SITES_BUCKET: 'sites',
    GOOGLE_CLOUD_PROJECT: 'dev19-test', NEXO_SITES_CAPTCHA_SITE_KEY: 'public-key', NEXO_SITES_CAPTCHA_AUTH: 'iam' }
  const publications = { sitesOrigin: 'https://sites.run.app', site: async () => ({ prefix: 'published/site/' }) }
  const options = { db: {}, projects: {}, publications, getAccessToken: () => assert.fail('La configuración pública no solicita credenciales.') }
  const handler = siteServer(env, options)
  const result = await handler(new Request('https://sites.run.app/sites/estudio/forms/config'))
  assert.equal(result.status, 200)
  assert.deepEqual(await result.json(), { provider: 'recaptcha-enterprise', siteKey: 'public-key', action: 'contact' })
  assert.throws(() => siteServer({ ...env, NEXO_SITES_CAPTCHA_AUTH: 'unsupported' }, options), /autenticación del captcha/)
})

test('la configuración pública del formulario solo revela la clave pública y respeta la retirada', async () => {
  const site = { prefix: 'published/site/' }
  const publications = { sitesOrigin: 'https://sites.run.app', site: async () => site,
    publicObjects: { read: () => { throw Error('No debe leer objetos para la configuración.') } } }
  const request = new Request('https://sites.run.app/sites/estudio/forms/config')
  const enabled = publicSites({ publications, captchaSiteKey: 'public-site-key' })
  assert.deepEqual(await (await enabled(request)).json(), { provider: 'recaptcha-enterprise', siteKey: 'public-site-key', action: 'contact' })
  assert.equal((await enabled(new Request(request.url, { method: 'POST' }))).status, 404)
  assert.equal((await publicSites({ publications })(request)).status, 503)
  site.withdrawn = true
  assert.equal((await enabled(request)).status, 410)
})

test('un dominio propio conserva el contrato relativo de contacto y el anterior endpoint absoluto', async () => {
  const calls = []
  const publications = { sitesDomain: 'sites.example', site: async () => ({ prefix: 'published/site/' }) }
  const handler = publicSites({ publications, captchaSiteKey: 'public-site-key', forms: { submit: async (...args) => calls.push(args) } })
  assert.equal((await handler(new Request('https://estudio.sites.example/forms/config'))).status, 200)
  for (const path of ['/forms/contact', '/sites/estudio/forms/contact']) {
    assert.equal((await handler(new Request('https://estudio.sites.example' + path, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'test-token', fields: { nombre: 'Prueba' } }) }))).status, 202)
  }
  assert.equal(calls.length, 2)
  assert.deepEqual(calls.map(call => call.slice(0, 2)), [['estudio', 'contact'], ['estudio', 'contact']])
})

test('el relay solo publica sitios o capacidades firmadas; no transmite cookies, UID ni cabeceras privadas', async () => {
  const calls = []
  const relay = publicRelay({ origin: 'https://sites.run.app', callbacks: 'https://callbacks.run.app',
    authenticate: async () => 'Bearer test-oidc', fetcher: async (url, options) => {
      calls.push({ url: String(url), options })
      return new Response('web', { headers: { 'Content-Type': 'text/html', 'Cache-Control': 'public, max-age=15',
        'Set-Cookie': 'must-not-escape=1', 'X-Nexo-User': 'private' } })
    } })
  const result = await relay(new Request('https://sites.run.app/sites/estudio/', { headers: { Cookie: 'private=1' } }), '192.0.2.10')
  assert.equal(await result.text(), 'web')
  assert.equal(result.headers.get('Set-Cookie'), null)
  assert.equal(result.headers.get('X-Nexo-User'), null)
  assert.equal(result.headers.get('Cache-Control'), 'public, max-age=15')
  assert.equal(calls[0].url, 'https://callbacks.run.app/internal/sites/serve')
  assert.equal(calls[0].options.headers.Authorization, 'Bearer test-oidc')
  const payload = JSON.parse(calls[0].options.body)
  assert.deepEqual(payload, { path: '/sites/estudio/', method: 'GET', clientIp: '192.0.2.10', contentType: '', body: '' })
  assert.equal(calls[0].options.headers.Cookie, undefined)
  for (const url of ['https://sites.run.app/v1/missions', 'https://other.run.app/sites/estudio/', 'https://sites.run.app/internal/runner/state']) {
    assert.equal((await relay(new Request(url), '192.0.2.10')).status, 404)
  }
  assert.equal((await relay(new Request('https://sites.run.app/sites/estudio/'), 'spoof')).status, 503)
  assert.equal((await relay(new Request('https://sites.run.app/sites/estudio/forms/contact', { method: 'POST', body: 'x'.repeat(32769) }), '192.0.2.10')).status, 413)
  assert.equal(calls.length, 1)
})

test('reCAPTCHA Enterprise exige token válido, acción, host y puntuación; la clave no va en la URL', async () => {
  let response = { tokenProperties: { valid: true, hostname: 'sites.run.app', action: 'contact' }, riskAnalysis: { score: 0.9 } }
  const verifier = verifyEnterpriseCaptcha({ project: 'dev19-test', siteKey: 'public-key', apiKey: 'server-test-key' }, async (url, options) => {
    assert.equal(url, 'https://recaptchaenterprise.googleapis.com/v1/projects/dev19-test/assessments')
    assert.equal(options.headers['X-Goog-Api-Key'], 'server-test-key')
    assert.deepEqual(JSON.parse(options.body), { event: { token: 'test-token', siteKey: 'public-key', expectedAction: 'contact' } })
    return Response.json(response)
  })
  const input = { token: 'test-token', hostname: 'sites.run.app', action: 'contact' }
  assert.equal(await verifier(input), true)
  assert.equal(await verifier({ ...input, hostname: 'other.run.app' }), false)
  response = { ...response, tokenProperties: { ...response.tokenProperties, valid: false } }
  assert.equal(await verifier(input), false)
  response = { tokenProperties: { valid: true, hostname: 'sites.run.app', action: 'contact' }, riskAnalysis: { score: 0.1 } }
  assert.equal(await verifier(input), false)
  assert.equal(await verifyEnterpriseCaptcha({ project: 'dev19-test', siteKey: 'public-key' })(input), false)
})

test('el diagnóstico de captcha distingue el upstream sin revelar credenciales, cuerpos ni campos ajenos', async () => {
  const events = []
  const input = { token: 'token-private-sentinel', hostname: 'hostname-private-sentinel', action: 'contact' }
  const config = { project: 'project-private-sentinel', siteKey: 'sitekey-private-sentinel', apiKey: 'apikey-private-sentinel',
    onFailure: event => events.push(event) }
  const error = { error: { message: input.token, details: [{ reason: 'API_KEY_SERVICE_BLOCKED', metadata: config }] } }
  assert.equal(await verifyEnterpriseCaptcha(config, async () => Response.json(error, { status: 403 }))(input), false)
  assert.deepEqual(events, [{ stage: 'upstream', status: 403, reason: 'API_KEY_SERVICE_BLOCKED' }])
  const assessment = { tokenProperties: { valid: true, hostname: input.hostname, action: input.action,
    invalidReason: input.token }, riskAnalysis: { score: 0.1 }, event: { token: input.token } }
  assert.equal(await verifyEnterpriseCaptcha(config, async () => Response.json(assessment))(input), false)
  assert.deepEqual(events[1], { stage: 'assessment', checks: { valid: true, hostname: true, action: true, score: false }, invalidReason: 'UNKNOWN' })
  assert.doesNotMatch(JSON.stringify(events), /private-sentinel/)
  assert.equal(await verifyEnterpriseCaptcha({ ...config, onFailure: () => { throw Error('logger') } },
    async () => Response.json(error, { status: 403 }))(input), false)
  error.error.details[0].reason = input.token
  assert.equal(await verifyEnterpriseCaptcha(config, async () => Response.json(error, { status: 403 }))(input), false)
  assert.deepEqual(events[2], { stage: 'upstream', status: 403, reason: 'UNKNOWN' })
})

test('la identidad IAM sustituye la clave sin relajar token, acción, host ni puntuación', async () => {
  const input = { token: 'unit-captcha-token', hostname: 'sites.run.app', action: 'contact' }
  const config = { project: 'dev19-test', siteKey: 'public-key', apiKey: 'unused-unit-key',
    getAccessToken: async () => 'unit-iam-token' }
  const fetcher = async (url, options) => {
    assert.equal(new URL(url).search, '')
    assert.equal(options.headers.Authorization, 'Bearer unit-iam-token')
    assert.equal(options.headers['X-Goog-Api-Key'], undefined)
    assert.deepEqual(JSON.parse(options.body), { event: { token: input.token, siteKey: config.siteKey, expectedAction: input.action } })
    return Response.json({ tokenProperties: { valid: true, hostname: input.hostname, action: input.action }, riskAnalysis: { score: 0.9 } })
  }
  assert.equal(await verifyEnterpriseCaptcha(config, fetcher)(input), true)
  assert.equal(await verifyEnterpriseCaptcha({ ...config, apiKey: undefined }, fetcher)(input), true)
  assert.equal(await verifyEnterpriseCaptcha(config, fetcher)({ ...input, hostname: 'other.run.app' }), false)
  assert.equal(await verifyEnterpriseCaptcha(config, async () => Response.json({
    tokenProperties: { valid: true, hostname: input.hostname, action: input.action }, riskAnalysis: { score: 0.9 },
  }))({ ...input, action: 'other' }), false)
  for (const assessment of [
    { tokenProperties: { valid: false, hostname: input.hostname, action: input.action }, riskAnalysis: { score: 0.9 } },
    { tokenProperties: { valid: true, hostname: input.hostname, action: input.action }, riskAnalysis: { score: 0.49 } },
  ]) assert.equal(await verifyEnterpriseCaptcha(config, async () => Response.json(assessment))(input), false)
})

test('un fallo de credenciales IAM rechaza sin fallback a la clave ni filtrar errores', async () => {
  const events = []
  for (const getAccessToken of [async () => { throw Error('private-auth-sentinel') }, async () => null]) {
    const config = { project: 'dev19-test', siteKey: 'public-key', apiKey: 'private-api-sentinel', getAccessToken,
      onFailure: event => events.push(event) }
    assert.equal(await verifyEnterpriseCaptcha(config, () => assert.fail('No debe llamar al upstream sin identidad.'))(
      { token: 'private-token-sentinel', hostname: 'private-host-sentinel', action: 'contact' }), false)
  }
  assert.deepEqual(events, [{ stage: 'authentication' }, { stage: 'authentication' }])
  assert.doesNotMatch(JSON.stringify(events), /private-/)
})

test('un contacto se entrega una sola vez al chat de su dueño, sin arrancar un agente ni aceptar otro UID', async () => {
  const records = new Map([['users/ana/missions/estudio', { userId: 'ana', state: 'completed', eventSeq: 0 }]])
  const db = { transaction: async work => work({ get: async key => records.get(key), set: (key, value) => records.set(key, value) }) }
  const publications = { site: async () => ({ uid: 'ana', project: 'users/ana/projects/estudio' }) }
  const notify = formNotification({ db, publications, now: () => 1234 })
  const contact = { id: 'a'.repeat(64), uid: 'ana', slug: 'estudio', fields: { nombre: 'Prueba', mensaje: '<script>texto ajeno</script>' } }
  await notify(contact)
  await notify(contact)
  assert.equal(records.get('users/ana/missions/estudio').eventSeq, 1)
  assert.equal(records.get('users/ana/missions/estudio').state, 'completed')
  assert.equal(records.get('users/ana/missions/estudio/events/0000000000000001').type, 'message.completed')
  const message = records.get('users/ana/missions/estudio/messages/contact-' + contact.id)
  assert.equal(message.role, 'assistant')
  assert.match(message.text, /persona externa/)
  assert.match(message.text, /<script>texto ajeno<\/script>/)
  await assert.rejects(notify({ ...contact, uid: 'otro' }), { status: 403 })
  assert.equal(records.size, 4)
})

test('P21 · S-5: con subdominio propio la app guarda datos en su origen; en dirección compartida va en caja de arena', async () => {
  const objects = { read: async name => Buffer.from(name.endsWith('.html') ? '<h1>Gastos</h1>' : 'x') }
  const own = publicSites({ publications: { sitesDomain: 'sites.example', site: async () => ({ prefix: 'p/' }), publicObjects: objects } })
  const page = await own(new Request('https://gastos.sites.example/'))
  assert.equal(page.status, 200)
  const policy = page.headers.get('Content-Security-Policy')
  assert.doesNotMatch(policy, /sandbox/, 'origen propio: el navegador deja guardar')
  assert.match(policy, /connect-src 'self'/)
  assert.match(policy, /frame-ancestors 'none'/)
  assert.doesNotMatch(policy, /connect-src[^;]*\*/, 'sin conexiones a cualquier sitio')
  assert.equal(page.headers.get('X-Content-Type-Options'), 'nosniff')
  const shared = publicSites({ publications: { sitesOrigin: 'https://sites.run.app', site: async () => ({ prefix: 'p/' }), publicObjects: objects } })
  const sandboxed = (await shared(new Request('https://sites.run.app/sites/gastos/index.html'))).headers.get('Content-Security-Policy')
  assert.match(sandboxed, /sandbox allow-scripts/)
  assert.doesNotMatch(sandboxed, /allow-same-origin/, 'dirección compartida: sin almacenamiento, para no ver los datos de otra app')
})
