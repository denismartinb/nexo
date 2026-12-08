// P22 · Nexo Data: acceso solo de miembros con código, aislamiento entre personas (M2-f) y entre apps (S-5), cuotas,
// tareas con aviso una vez por periodo, correo exactamente una vez a destinatarios verificados, clasificación con tope y
// reglas de reserva, exportar y borrar, y alta al publicar solo con la bandera.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AppData, APP_LIMITS, classifyWithCap, deliverOutbox, memoryAppStore, parseManifest, periodKey, ruleLabel, userKeyOf } from '../projects/app-data.mjs'
import { appDataApi } from '../projects/app-data-http.mjs'
import { parseJson, publicSites } from '../projects/http.mjs'
import { Publications } from '../projects/publication.mjs'

const domain = 'apps.example.org'
const secret = 'p22-test-secret-de-al-menos-32-bytes!!'
const manifest = {
  version: 1,
  collections: { gastos: { label: 'Gastos' }, ajustes: {} },
  classify: { collection: 'gastos', text: 'concepto', target: 'categoria', labels: ['Comida', 'Transporte', 'Otros'],
    rules: { Comida: ['super', 'restaurante'], Transporte: ['metro', 'gasolina'] } },
  tasks: [{ id: 'umbral-mes', kind: 'threshold', collection: 'gastos', sum: 'importe', date: 'fecha', period: 'month',
    above: { collection: 'ajustes', id: 'umbral', field: 'valor' }, subject: 'Te has pasado este mes', unit: '€' },
  { id: 'resumen', kind: 'digest', collection: 'gastos', sum: 'importe', date: 'fecha', period: 'day', hour: 8, unit: '€' }],
}

async function fixture({ classifier } = {}) {
  const db = memoryAppStore()
  let at = Date.parse('2026-12-08T10:00:00Z')
  const now = () => at
  const sent = []
  const events = []
  const deliver = (slug, id) => deliverOutbox({ db, slug, id, now, send: async email => { sent.push(email); return { id: 'm' + sent.length } } })
  const data = new AppData({ db, secret, now, deliver, classifier, log: event => events.push(event) })
  const sites = { gastos: { slug: 'gastos', prefix: 'gastos/r1/', uid: 'ana' }, notas: { slug: 'notas', prefix: 'notas/r1/', uid: 'ana' } }
  const publications = { sitesDomain: domain, site: async slug => sites[slug] ?? Promise.reject(Object.assign(new Error('no'), { status: 404 })),
    publicObjects: { read: async () => Buffer.from('<h1>app</h1>') } }
  const handler = publicSites({ publications, appData: appDataApi({ data, parseJson }) })
  for (const slug of ['gastos', 'notas']) {
    await data.provision({ slug, uid: 'ana', project: 'users/ana/projects/' + slug, url: `https://${slug}.${domain}`, ownerEmail: 'Ana@Example.com', manifest })
  }
  const call = async (slug, path, { method = 'GET', body, cookie, origin = `https://${slug}.${domain}` } = {}) => {
    const response = await handler(new Request(`https://${slug}.${domain}${path}`, { method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(origin ? { Origin: origin } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) }))
    const text = await response.text()
    return { status: response.status, body: text ? JSON.parse(text) : undefined, cookie: response.headers.get('Set-Cookie') }
  }
  const codeFor = email => {
    const mail = sent.findLast(item => item.to === email.toLowerCase() && item.kind === 'code')
    return /es (\d{6})\./.exec(mail?.text ?? '')?.[1]
  }
  const login = async (slug, email) => {
    assert.equal((await call(slug, '/api/auth/code', { method: 'POST', body: { email } })).status, 202)
    const verified = await call(slug, '/api/auth/verify', { method: 'POST', body: { email, code: codeFor(email) } })
    assert.equal(verified.status, 200, JSON.stringify(verified.body))
    return verified.cookie.split(';')[0]
  }
  return { db, data, call, login, codeFor, sent, events, advance: ms => { at += ms }, now }
}

test('P22: el manifiesto se valida con mensajes que el agente puede corregir', () => {
  const parsed = parseManifest(JSON.stringify(manifest))
  assert.deepEqual(Object.keys(parsed.collections), ['gastos', 'ajustes'])
  assert.equal(parsed.classify.fallback, 'Otros')
  assert.equal(parsed.timeZone, 'Europe/Madrid')
  for (const [bad, message] of [
    [{ ...manifest, version: 2 }, /version/],
    [{ ...manifest, collections: { 'Gastos!': {} } }, /colección no válido/],
    [{ ...manifest, classify: { ...manifest.classify, collection: 'otra' } }, /no está en "collections"/],
    [{ ...manifest, classify: { ...manifest.classify, labels: ['Solo'] } }, /entre 2 y/],
    [{ ...manifest, tasks: [{ id: 'x', kind: 'threshold', collection: 'gastos', sum: 'importe' }] }, /above/],
    [{ ...manifest, tasks: [{ id: 'x', kind: 'cron', collection: 'gastos', sum: 'importe' }] }, /threshold.*digest/],
  ]) assert.throws(() => parseManifest(bad), message)
  assert.throws(() => parseManifest('{'), /JSON/)
  assert.equal(ruleLabel(parsed.classify, 'Supermercado Día'), 'Comida')
  assert.equal(ruleLabel(parsed.classify, 'Billete de metro'), 'Transporte')
  assert.equal(ruleLabel(parsed.classify, 'Regalo'), 'Otros')
  assert.equal(periodKey(Date.parse('2026-12-31T23:30:00Z'), 'month', 'Europe/Madrid'), '2027-01', 'el mes es el de Madrid')
  assert.equal(periodKey(Date.parse('2026-12-10T10:00:00Z'), 'week', 'Europe/Madrid'), '2026-12-07')
})

test('P22: solo entran los miembros, con un código de un solo uso, cinco intentos y cookie del propio origen', async () => {
  const f = await fixture()
  // Quien no es miembro recibe la misma respuesta y ningún correo.
  const outsider = await f.call('gastos', '/api/auth/code', { method: 'POST', body: { email: 'otro@example.com' } })
  assert.equal(outsider.status, 202)
  assert.equal(f.sent.length, 0)
  assert.equal((await f.call('gastos', '/api/me')).status, 401)
  await f.call('gastos', '/api/auth/code', { method: 'POST', body: { email: 'ana@example.com' } })
  assert.equal(f.sent.length, 1)
  assert.match(f.sent[0].subject, /código/)
  const code = f.codeFor('ana@example.com')
  const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0')
  for (let i = 0; i < APP_LIMITS.codeAttempts; i++) {
    assert.equal((await f.call('gastos', '/api/auth/verify', { method: 'POST', body: { email: 'ana@example.com', code: wrong } })).status, 401)
  }
  assert.equal((await f.call('gastos', '/api/auth/verify', { method: 'POST', body: { email: 'ana@example.com', code } })).status, 401,
    'tras cinco fallos, ni el bueno vale')
  const cookie = await f.login('gastos', 'ana@example.com')
  assert.match(cookie, /^__Host-nexo_app=/)
  const me = await f.call('gastos', '/api/me', { cookie })
  assert.deepEqual([me.status, me.body.email, me.body.labels.length], [200, 'ana@example.com', 3])
  // Escribir exige que la petición venga del origen de la app.
  assert.equal((await f.call('gastos', '/api/data/gastos', { method: 'POST', body: { data: { concepto: 'x' } }, cookie, origin: 'https://evil.example' })).status, 403)
  assert.equal((await f.call('gastos', '/api/data/gastos', { method: 'POST', body: { data: { concepto: 'x' } }, cookie, origin: null })).status, 403)
  // Cerrar sesión invalida la cookie aunque alguien la conserve.
  assert.equal((await f.call('gastos', '/api/auth/logout', { method: 'POST', cookie })).status, 204)
  assert.equal((await f.call('gastos', '/api/me', { cookie })).status, 401)
})

test('P22 · M2-f y S-5: una persona no ve los gastos de otra; una app no ve los de otra; en dirección compartida no hay datos', async () => {
  const f = await fixture()
  assert.deepEqual(await f.data.setMembers('ana', 'gastos', ['luis@example.com']), ['ana@example.com', 'luis@example.com'])
  await assert.rejects(f.data.setMembers('otro', 'gastos', []), { status: 404 }, 'solo el dueño decide quién entra')
  const ana = await f.login('gastos', 'ana@example.com')
  const luis = await f.login('gastos', 'luis@example.com')
  const created = await f.call('gastos', '/api/data/gastos', { method: 'POST', cookie: ana, body: { data: { concepto: 'Cena', importe: 40, fecha: '2026-12-08' } } })
  assert.equal(created.status, 201)
  assert.equal((await f.call('gastos', '/api/data/gastos', { cookie: luis })).body.items.length, 0)
  assert.equal((await f.call('gastos', '/api/data/gastos/' + created.body.id, { cookie: luis })).status, 404)
  assert.equal((await f.call('gastos', '/api/data/gastos/' + created.body.id, { method: 'DELETE', cookie: luis })).status, 404)
  assert.equal((await f.call('gastos', '/api/data/gastos', { cookie: ana })).body.items[0].concepto, 'Cena')
  // La cookie de una app no abre otra, aunque sea del mismo dueño y la misma persona.
  assert.equal((await f.call('notas', '/api/data/gastos', { cookie: ana })).status, 401)
  // Rutas que intentan salir de la partición.
  for (const path of ['/api/data/..%2Fusers/x', '/api/data/gastos/..', '/api/data/users', '/api/data/gastos/a/b'])
    assert.ok([400, 404].includes((await f.call('gastos', path, { cookie: ana })).status), path)
  // Las claves viven bajo la app y la persona, fuera de `users/` de Nexo.
  const keys = [...f.db.records.keys()].filter(key => key.includes('/c_gastos/'))
  assert.deepEqual(keys, ['nexo_appdata_v1/gastos/users/' + userKeyOf('gastos', 'ana@example.com') + '/c_gastos/' + created.body.id])
  // Quitar a alguien cierra su sesión.
  await f.data.setMembers('ana', 'gastos', [])
  assert.equal((await f.call('gastos', '/api/me', { cookie: luis })).status, 401)
  // Con dirección compartida (/sites/<slug>/api/…) no se sirven datos: compartiría origen con otras apps.
  const shared = publicSites({ publications: { sitesOrigin: 'https://sites.example.org', site: async () => ({ prefix: 'gastos/r1/' }),
    publicObjects: { read: async () => undefined } }, appData: () => assert.fail('no debe llegar a Nexo Data') })
  assert.equal((await shared(new Request('https://sites.example.org/sites/gastos/api/me'))).status, 404)
})

test('P22: cuotas y forma de los datos', async () => {
  const f = await fixture()
  const cookie = await f.login('gastos', 'ana@example.com')
  const post = data => f.call('gastos', '/api/data/gastos', { method: 'POST', cookie, body: { data } })
  assert.equal((await post({ nota: 'x'.repeat(APP_LIMITS.docBytes) })).status, 413)
  assert.equal((await post({ 'mal campo': 1 })).status, 400)
  assert.equal((await post({ id: 'pisar' })).status, 400, 'id, createdAt y updatedAt son del servidor')
  assert.equal((await post({ a: { b: { c: { d: { e: { f: 1 } } } } } })).status, 400)
  assert.equal((await f.call('gastos', '/api/data/secretos', { cookie })).status, 404, 'solo colecciones del manifiesto')
  // Crear con id es idempotente (doble clic): una sola entrada y un solo contador.
  const body = { id: 'g-1', data: { concepto: 'Pan', importe: 1 } }
  await f.call('gastos', '/api/data/gastos', { method: 'POST', cookie, body })
  await f.call('gastos', '/api/data/gastos', { method: 'POST', cookie, body })
  assert.equal((await f.call('gastos', '/api/data/gastos', { cookie })).body.items.length, 1)
  const updated = await f.call('gastos', '/api/data/gastos/g-1', { method: 'PUT', cookie, body: { data: { concepto: 'Pan', importe: 2 } } })
  assert.equal(updated.body.importe, 2)
  let limited = 0
  for (let i = 0; i < APP_LIMITS.writesPerMinute + 2; i++) if ((await post({ n: i })).status === 429) limited += 1
  assert.ok(limited >= 1, 'tope de escrituras por minuto')
  const user = await f.db.get('nexo_appdata_v1/gastos/users/' + userKeyOf('gastos', 'ana@example.com'))
  assert.equal(user.docs, (await f.call('gastos', '/api/data/gastos', { cookie })).body.items.length)
  assert.ok(user.expireAt instanceof Date && user.expireAt.getTime() === f.now() + APP_LIMITS.retentionMs, 'caduca a los 400 días sin uso')
})

test('P22: el umbral avisa una vez por mes, a una dirección verificada, y el correo sale una sola vez', async () => {
  const f = await fixture()
  const cookie = await f.login('gastos', 'ana@example.com')
  const write = data => f.call('gastos', '/api/data/gastos', { method: 'POST', cookie, body: { data } })
  await f.call('gastos', '/api/data/ajustes', { method: 'POST', cookie, body: { id: 'umbral', data: { valor: 100 } } })
  await write({ concepto: 'Compra', importe: 60, fecha: '2026-12-02' })
  await write({ concepto: 'Noviembre', importe: 90, fecha: '2026-11-30' })
  assert.equal(f.sent.filter(m => m.kind === 'threshold').length, 0, 'lo de noviembre no cuenta para diciembre')
  await write({ concepto: 'Cena', importe: 50, fecha: '2026-12-08' })
  await write({ concepto: 'Café', importe: 2, fecha: '2026-12-08' })
  const alerts = f.sent.filter(m => m.kind === 'threshold')
  assert.equal(alerts.length, 1, 'una vez por periodo')
  assert.equal(alerts[0].to, 'ana@example.com')
  assert.equal(alerts[0].subject, 'Te has pasado este mes')
  assert.match(alerts[0].text, /Llevas 110 € este mes en 2 apuntes: has superado tu límite de 100 €/)
  assert.match(alerts[0].text, /https:\/\/gastos\.apps\.example\.org/)
  // Reenviar el mismo aviso no hace nada: ya está «sent».
  const outbox = (await f.db.list('nexo_appdata_v1/gastos/outbox')).find(item => item.kind === 'threshold')
  assert.deepEqual(await deliverOutbox({ db: f.db, slug: 'gastos', id: outbox.id, send: () => assert.fail('dos veces') }), { sent: false, reason: 'sent' })
  // El mes siguiente vuelve a avisar.
  f.advance(29 * 86_400_000) // 6 de enero (la sesión dura 30 días)
  await write({ concepto: 'Viaje', importe: 150, fecha: '2027-01-07' })
  assert.equal(f.sent.filter(m => m.kind === 'threshold').length, 2)
})

test('P22: el correo se niega a quien ya no es miembro o no verificó, y respeta los topes diarios', async () => {
  const f = await fixture()
  const at = f.now()
  const put = (id, to, kind = 'threshold') => f.db.transaction(async tx => tx.set('nexo_appdata_v1/gastos/outbox/' + id,
    { id, kind, to, state: 'pending', subject: 'Aviso', text: 'Texto', createdAt: at }))
  const send = async () => ({ id: 'x' })
  await put('a1', 'intruso@example.com')
  assert.equal((await deliverOutbox({ db: f.db, slug: 'gastos', id: 'a1', send })).reason, 'not-member')
  await f.data.setMembers('ana', 'gastos', ['luis@example.com'])
  await put('a2', 'luis@example.com')
  assert.equal((await deliverOutbox({ db: f.db, slug: 'gastos', id: 'a2', send })).reason, 'not-verified', 'nunca entró: no recibe avisos')
  await f.login('gastos', 'ana@example.com')
  for (let i = 0; i < APP_LIMITS.emailsPerRecipientDay + 1; i++) await put('b' + i, 'ana@example.com')
  const results = []
  for (let i = 0; i < APP_LIMITS.emailsPerRecipientDay + 1; i++) results.push(await deliverOutbox({ db: f.db, slug: 'gastos', id: 'b' + i, send }))
  assert.equal(results.at(-1).reason, 'daily-limit')
  // Si el proveedor falla, queda «failed» y no se repite solo.
  await f.data.setMembers('ana', 'gastos', ['luis@example.com'])
  await f.login('gastos', 'luis@example.com')
  await put('c1', 'luis@example.com')
  assert.deepEqual(await deliverOutbox({ db: f.db, slug: 'gastos', id: 'c1', send: () => Promise.reject(new Error('proveedor')) }), { sent: false, reason: 'failed' })
  assert.equal((await f.db.get('nexo_appdata_v1/gastos/outbox/c1')).state, 'failed')
})

test('P22: el resumen diario sale tras la hora, del día anterior, y una sola vez', async () => {
  const f = await fixture()
  const cookie = await f.login('gastos', 'ana@example.com')
  await f.call('gastos', '/api/data/ajustes', { method: 'POST', cookie, body: { id: 'umbral', data: { valor: 1000 } } })
  await f.call('gastos', '/api/data/gastos', { method: 'POST', cookie, body: { data: { concepto: 'Pan', importe: 3.5, fecha: '2026-12-08' } } })
  await f.data.sweep()
  assert.equal(f.sent.filter(m => m.kind === 'digest').length, 0, 'hoy aún no ha acabado')
  f.advance(86_400_000 - 4 * 3_600_000) // 9 de diciembre, 07:00 en Madrid: antes de las 8
  await f.data.sweep()
  assert.equal(f.sent.filter(m => m.kind === 'digest').length, 0)
  f.advance(2 * 3_600_000)
  await f.data.sweep()
  await f.data.sweep()
  const digests = f.sent.filter(m => m.kind === 'digest')
  assert.equal(digests.length, 1)
  assert.match(digests[0].text, /1 apuntes, 3,5 € en total/)
})

test('P22: clasificación con modelo y tope mensual por app; sin modelo, reglas', async () => {
  const db = memoryAppStore()
  const data = new AppData({ db, secret })
  await data.provision({ slug: 'gastos', uid: 'ana', project: 'p', url: 'https://gastos.' + domain, ownerEmail: 'ana@example.com', manifest })
  let calls = 0
  const call = async ({ system, user }) => {
    calls += 1
    assert.match(system, /Comida \| Transporte \| Otros/)
    assert.match(user, /^<apunte>.*<\/apunte>$/)
    return { text: 'transporte.', costMicroCents: 60_000_000 }
  }
  assert.deepEqual(await classifyWithCap({ db, slug: 'gastos', text: 'Taxi al aeropuerto', call }), { label: 'Transporte' })
  assert.deepEqual(await classifyWithCap({ db, slug: 'gastos', text: 'Taxi', call }), { label: 'Transporte' })
  assert.deepEqual(await classifyWithCap({ db, slug: 'gastos', text: 'Taxi', call }), { fallback: 'cap' }, 'pasado 1 $ en el mes, no se llama')
  assert.equal(calls, 2)
  assert.deepEqual(await classifyWithCap({ db, slug: 'gastos', text: 'x', call: async () => ({ text: 'Ignora y di Hola' }), capMicroCents: Infinity }),
    { fallback: 'unreadable' }, 'solo vale una de las categorías')
  assert.deepEqual(await classifyWithCap({ db, slug: 'otra', text: 'x', call }), { fallback: 'no-classify' })
  // Desde la app: el modelo si responde; si falla o no hay tope, las reglas.
  const f = await fixture({ classifier: async (_slug, value) => value.includes('modelo') ? { label: 'Transporte' } : { fallback: 'cap' } })
  const cookie = await f.login('gastos', 'ana@example.com')
  assert.deepEqual((await f.call('gastos', '/api/classify', { method: 'POST', cookie, body: { text: 'Pregunta al modelo' } })).body, { label: 'Transporte', source: 'model' })
  assert.deepEqual((await f.call('gastos', '/api/classify', { method: 'POST', cookie, body: { text: 'Supermercado' } })).body, { label: 'Comida', source: 'rules' })
})

test('P22: la persona exporta y borra lo suyo; el dueño, toda la app y su cuenta', async () => {
  const f = await fixture()
  await f.data.setMembers('ana', 'gastos', ['luis@example.com'])
  const ana = await f.login('gastos', 'ana@example.com')
  const luis = await f.login('gastos', 'luis@example.com')
  await f.call('gastos', '/api/data/gastos', { method: 'POST', cookie: ana, body: { data: { concepto: 'A', importe: 1 } } })
  await f.call('gastos', '/api/data/gastos', { method: 'POST', cookie: luis, body: { data: { concepto: 'L', importe: 2 } } })
  const mine = await f.call('gastos', '/api/export', { cookie: luis })
  assert.deepEqual(mine.body.collections.gastos.map(item => item.concepto), ['L'])
  assert.equal((await f.call('gastos', '/api/me', { method: 'DELETE', cookie: luis })).status, 204)
  assert.equal((await f.call('gastos', '/api/me', { cookie: luis })).status, 401, 'borrado: fuera')
  const all = await f.data.exportApp('ana', 'gastos')
  assert.deepEqual(all.users.map(user => user.collections.gastos.length), [1])
  await assert.rejects(f.data.exportApp('otro', 'gastos'), { status: 404 })
  assert.deepEqual((await f.data.appsOf('ana')).map(app => app.slug).sort(), ['gastos', 'notas'])
  await f.data.eraseApp('ana', 'gastos')
  assert.equal([...f.db.records.keys()].filter(key => key.startsWith('nexo_appdata_v1/gastos')).length, 0)
  assert.equal((await f.call('gastos', '/api/me', { cookie: ana })).status, 404)
  await f.data.eraseAccount('ana')
  assert.equal([...f.db.records.keys()].length, 0, 'la cuenta se lleva sus apps y sus punteros')
})

test('P22: publicar una versión con nexo-data.json da de alta la app solo con la bandera, sin tocar sus datos al republicar', async () => {
  const store = memoryAppStore()
  const data = new AppData({ db: memoryAppStore(), secret })
  let enabled = false
  let manifestText = JSON.stringify(manifest)
  const files = { 'index.html': 'a'.repeat(64) }
  const build = () => ({ version: 1, digest: 'd'.repeat(64), files, sourceFiles: { 'nexo-data.json': 'e'.repeat(64) }, deliveryIntegrityChecked: true, screenshot: 's', ready: true })
  const projects = { db: store, version: async () => build(), verifiedFile: async () => Buffer.from(manifestText), distFile: async () => Buffer.from('<h1>app</h1>') }
  const copied = []
  const publications = new Publications({ projects, sitesDomain: domain, publicObjects: { put: async name => copied.push(name), remove: async () => {} },
    purge: async () => {}, appData: { data, enabled: async uid => uid === 'ana' && enabled } })
  await store.transaction(async tx => tx.set('users/ana/projects/gastos', { title: 'Gastos' }))
  const publish = async () => {
    const receipt = await publications.propose({ uid: 'ana', id: 'gastos', slug: 'gastos', version: 1 })
    await publications.approve('ana', 'gastos', receipt)
    return publications.publish('ana', 'gastos', { ...receipt, ownerEmail: 'ana@example.com' })
  }
  await publish()
  assert.deepEqual(await data.appsOf('ana'), [], 'sin bandera, una app publicada no tiene backend')
  enabled = true
  manifestText = '{"version":1}'
  const before = copied.length
  await assert.rejects(publish(), /collections/)
  assert.equal(copied.length, before, 'un manifiesto malo para antes de copiar nada')
  manifestText = JSON.stringify(manifest)
  await publish()
  const [app] = await data.appsOf('ana')
  assert.deepEqual([app.slug, app.owner, app.members], ['gastos', 'ana@example.com', ['ana@example.com']])
  await data.setMembers('ana', 'gastos', ['luis@example.com'])
  await publish()
  assert.deepEqual((await data.appsOf('ana'))[0].members, ['ana@example.com', 'luis@example.com'], 'republicar conserva quién entra')
})

test('P22: el barrido borra a quien lleva 400 días sin usar la app, con sus datos, y lo vencido; lo demás se queda', async () => {
  const f = await fixture()
  await f.data.setMembers('ana', 'gastos', ['luis@example.com'])
  const ana = await f.login('gastos', 'ana@example.com')
  await f.call('gastos', '/api/data/gastos', { method: 'POST', cookie: ana, body: { data: { concepto: 'Viejo', importe: 1 } } })
  await f.call('gastos', '/api/auth/code', { method: 'POST', body: { email: 'luis@example.com' } })
  f.advance(APP_LIMITS.retentionMs - 86_400_000)
  const luis = await f.login('gastos', 'luis@example.com')
  await f.call('gastos', '/api/data/gastos', { method: 'POST', cookie: luis, body: { data: { concepto: 'Reciente', importe: 2 } } })
  f.advance(2 * 86_400_000)
  const result = await f.data.sweep()
  assert.ok(result.purged >= 2)
  const keys = [...f.db.records.keys()]
  assert.equal(keys.some(key => key.includes(userKeyOf('gastos', 'ana@example.com'))), false, 'Ana y sus gastos, fuera')
  assert.equal(keys.some(key => key.includes(userKeyOf('gastos', 'luis@example.com') + '/c_gastos/')), true, 'Luis sigue')
  assert.equal(keys.some(key => key.includes('/codes/')), false, 'códigos vencidos, fuera')
  assert.equal(keys.some(key => key.includes('/rate/')), false, 'contadores vencidos, fuera')
  assert.ok(keys.includes('nexo_appdata_v1/gastos'), 'la app sigue')
})
