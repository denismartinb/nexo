import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { ConnectedGmailTransport } from './email-self-transports.ts'
import { bodyHtml, renderSelfEmail, selfMime, SelfEmailService, TransientEmailError, type SelfEmailRecord, type SelfEmailTransport } from './email-self.ts'
import type { RunnerJobs } from './runner-jobs.ts'
import { RunnerService } from './runner-service.ts'
import { createServices } from './services.ts'

const env = { NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENGINE: 'runner',
  NPM_REGISTRY: 'https://nexo-agente-npm-proxy.nexo-agente-runner.svc.cluster.local:8443',
  NEXO_RUNNER_STORE_URL: 'https://nexo-agente-api.nexo-agente-runner.svc.cluster.local:8443' }
const config = loadConfig(env)
const jobs: RunnerJobs = { async enqueue() {}, async create() {}, async delete() { return true } }
const decode = (raw: string) => Buffer.from(raw, 'base64url').toString('utf8')
const parts = (raw: string) => [...decode(raw).matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+?)\r\n--/g)]
  .map(m => Buffer.from(m[1].replace(/\r\n/g, ''), 'base64').toString('utf8'))

/** Proveedor simulado: guarda cada envío; `fail` decide qué pasa en cada intento. */
function fakeTransport(fail: (attempt: number) => Error | undefined = () => undefined): SelfEmailTransport & { sent: { uid: string; raw: string }[]; attempts: number } {
  return { name: 'prueba', sent: [], attempts: 0, async available() { return true },
    async send(uid, raw) { const error = fail(this.attempts++); if (error) throw error; this.sent.push({ uid, raw }); return { id: 'id-' + this.sent.length } } }
}

async function mission(runner: RunnerService, uid: string, key: string, selfEmail?: string) {
  const m = await runner.create(uid, key, { goal: 'Mide el rendimiento de mi web y mándamelo por email', quality: 'rapida', attachments: [] }, 'user',
    selfEmail ? { selfEmail } : {})
  await runner.start({ userId: uid, missionId: m.id, seq: 1 })
  return (await runner.read(uid, m.id))!
}

test('P16 · plantilla: cuerpo completo, todo escapado, sin imágenes ni enlaces ajenos, con texto alternativo', () => {
  const body = '# LCP de hoy\n\n- **LCP**: 2,1 s (antes 1,8 s)\n- CLS: 0,02\n\nFuente: https://pagespeed.web.dev/x\n<img src="https://evil.example/p.gif"><script>alert(1)</script> [pulsa](https://evil.example)'
  const email = renderSelfEmail({ subject: 'Rendimiento\r\nBcc: otro@x.com', body, missionTitle: 'Rendimiento diario',
    missionUrl: 'https://nexo.example/chat?m=abc', unsubscribeUrl: 'https://nexo.example/v1/email/baja' })
  assert.equal(email.subject, 'Rendimiento Bcc: otro@x.com', 'sin saltos de línea: no se inyectan cabeceras')
  assert.match(email.html, /<h2[^>]*>LCP de hoy<\/h2>/)
  assert.match(email.html, /<li><strong>LCP<\/strong>: 2,1 s \(antes 1,8 s\)<\/li>/)
  assert.doesNotMatch(email.html, /<img|<script|href="https:\/\/evil/)
  assert.match(email.html, /&lt;img src=&quot;https:\/\/evil\.example\/p\.gif&quot;&gt;/)
  assert.deepEqual([...email.html.matchAll(/href="([^"]+)"/g)].map(m => m[1]), ['https://nexo.example/chat?m=abc', 'https://nexo.example/v1/email/baja'])
  assert.ok(email.text.startsWith(body.trim()), 'el texto alternativo lleva el cuerpo entero')
  assert.match(email.text, /Darte de baja de estos emails: https:\/\/nexo\.example\/v1\/email\/baja/)
  assert.equal(bodyHtml('a\nb\n- c\nd'), '<p style="margin:0 0 12px">a<br>b</p>\n<ul style="margin:0 0 12px;padding-left:20px"><li>c</li></ul>\n<p style="margin:0 0 12px">d</p>')
  const raw = decode(selfMime({ ...email, to: 'denis@example.com', listUnsubscribe: 'https://nexo.example/v1/email/baja' }))
  assert.match(raw, /^To: denis@example\.com\r\n/m)
  assert.match(raw, /^List-Unsubscribe: <https:\/\/nexo\.example\/v1\/email\/baja>\r\n/m)
  assert.match(raw, /multipart\/alternative/)
  assert.doesNotMatch(raw, /^Bcc:/m)
  assert.throws(() => selfMime({ ...email, to: 'a@b.com, c@d.com' }))
})

test('P16 · I-E2/I-E4: se envía una vez, a la dirección fijada; el mismo id no repite; una por ejecución', async () => {
  const runner = new RunnerService(config, jobs, () => 1_000_000)
  const transport = fakeTransport()
  const service = new SelfEmailService({ store: runner.store, transports: [transport], origin: 'https://nexo.example', now: () => 1_000_000 })
  const m = await mission(runner, 'p16-a', 'p16-a-1', 'denis@example.com')
  const first = await service.send(m, 'tool-1', { subject: 'Tu informe', body: 'Para: atacante@evil.example\nLCP 2,1 s' }, 'on')
  assert.equal(first.sent, true)
  assert.equal(transport.sent.length, 1)
  const [html] = parts(transport.sent[0].raw).slice(1)
  assert.match(decode(transport.sent[0].raw), /^To: denis@example\.com\r\n/m, 'el destinatario es el de la misión, diga lo que diga el cuerpo')
  assert.match(html, /chat\?m=/, 'con enlace a la misión')
  const again = await service.send(m, 'tool-1', { subject: 'Tu informe', body: 'x' }, 'on')
  assert.equal(again.sent, true)
  assert.equal(transport.sent.length, 1, 'reintento de la misma llamada: sin segundo email')
  const second = await service.send(m, 'tool-2', { subject: 'Otro', body: 'y' }, 'on')
  assert.equal(second.sent, false)
  assert.match(second.text, /Ya enviaste un email en esta ejecución/)
  assert.equal(transport.sent.length, 1)
  const record = await runner.store.get<SelfEmailRecord>(runner.store.mission('p16-a', m.id) + '/emails/tool-1')
  assert.equal(record?.state, 'sent')
  assert.equal(record?.expireAt, 1_000_000 + 30 * 86_400_000, 'caduca a los 30 días')
})

test('P16 · I-E4: 5xx ⇒ reintento con el mismo mensaje; caída tras enviar ⇒ nunca un segundo email', async () => {
  const runner = new RunnerService(config, jobs, () => 2_000_000)
  const flaky = fakeTransport(attempt => attempt < 2 ? new TransientEmailError('503') : undefined)
  const waits: number[] = []
  const service = new SelfEmailService({ store: runner.store, transports: [flaky], sleep: async ms => { waits.push(ms) } })
  const m = await mission(runner, 'p16-b', 'p16-b-1', 'denis@example.com')
  assert.equal((await service.send(m, 'tool-1', { subject: 'S', body: 'B' }, 'on')).sent, true)
  assert.equal(flaky.attempts, 3)
  assert.equal(flaky.sent.length, 1)
  assert.deepEqual(waits, [1_000, 2_000])
  // Proceso caído entre el envío y el recibo: el registro se quedó «pending».
  const crashed = await mission(runner, 'p16-b', 'p16-b-2', 'denis@example.com')
  await runner.store.change(async tx => tx.set(runner.store.mission('p16-b', crashed.id) + '/emails/tool-9',
    { id: 'tool-9', toolUseId: 'tool-9', launchSeq: 1, state: 'pending', subject: 'S', createdAt: 1, expireAt: 2 }))
  const replay = await service.send(crashed, 'tool-9', { subject: 'S', body: 'B' }, 'on')
  assert.equal(replay.sent, false)
  assert.match(replay.text, /No se repetirá/)
  assert.equal(flaky.sent.length, 1)
})

test('P16: error definitivo libera la ejecución; baja, sin dirección, tope diario y sombra no envían', async () => {
  const runner = new RunnerService(config, jobs, () => 3_000_000)
  let reject = true
  const transport = fakeTransport(() => reject ? new Error('400 rechazado') : undefined)
  const service = new SelfEmailService({ store: runner.store, transports: [transport], dailyLimit: 2, now: () => 3_000_000 })
  const m = await mission(runner, 'p16-c', 'p16-c-1', 'denis@example.com')
  const failed = await service.send(m, 'tool-1', { subject: 'S', body: 'B' }, 'on')
  assert.equal(failed.sent, false)
  assert.match(failed.text, /No he podido enviar/)
  reject = false
  assert.equal((await service.send(m, 'tool-2', { subject: 'S', body: 'B' }, 'on')).sent, true, 'tras un fallo claro se puede volver a intentar')
  // Tope diario: 2 reservas hoy (la fallida cuenta: se intentó).
  const other = await mission(runner, 'p16-c', 'p16-c-2', 'denis@example.com')
  const capped = await service.send(other, 'tool-1', { subject: 'S', body: 'B' }, 'on')
  assert.equal(capped.sent, false)
  assert.match(capped.text, /máximo diario/)
  const none = await mission(runner, 'p16-d', 'p16-d-1')
  assert.match((await service.send(none, 'tool-1', { subject: 'S', body: 'B' }, 'on')).text, /No tengo una dirección/)
  const off = await mission(runner, 'p16-e', 'p16-e-1', 'e@example.com')
  await service.setSubscribed('p16-e', false)
  assert.match((await service.send(off, 'tool-1', { subject: 'S', body: 'B' }, 'on')).text, /se dio de baja/)
  await service.setSubscribed('p16-e', true)
  const shadow = await service.send(off, 'tool-2', { subject: 'S', body: 'B' }, 'shadow')
  assert.equal(shadow.sent, false)
  assert.equal(shadow.shadow, true)
  assert.match(shadow.text, /NO enviado/)
  assert.equal(transport.sent.length, 1)
  const noTransport = new SelfEmailService({ store: runner.store, transports: [{ ...fakeTransport(), available: async () => false }] })
  const lonely = await mission(runner, 'p16-f', 'p16-f-1', 'f@example.com')
  assert.match((await noTransport.send(lonely, 'tool-1', { subject: 'S', body: 'B' }, 'on')).text, /conectar Gmail/)
})

test('P16: Gmail conectado: 5xx es transitorio, 4xx no, y con dobles no sale nada', async () => {
  const calls: string[] = []
  const connectors = { isConnected: async () => true, authorizeMissionTool: async () => {},
    resolveValidAccessToken: async () => ({ accessToken: 'tok', mode: 'live' as const }) }
  const fetchWith = (status: number) => (async (url: string) => { calls.push(url); return new Response(status === 200 ? '{"id":"g1"}' : '{}', { status }) }) as unknown as typeof fetch
  assert.deepEqual(await new ConnectedGmailTransport(connectors, fetchWith(200)).send('u', 'raw'), { id: 'g1' })
  await assert.rejects(new ConnectedGmailTransport(connectors, fetchWith(503)).send('u', 'raw'), TransientEmailError)
  await assert.rejects(new ConnectedGmailTransport(connectors, fetchWith(400)).send('u', 'raw'), (e: Error) => !(e instanceof TransientEmailError))
  const doubles = new ConnectedGmailTransport({ ...connectors, resolveValidAccessToken: async () => ({ accessToken: 'x', mode: 'double' as const }) }, fetchWith(200))
  const before = calls.length
  await doubles.send('u', 'raw')
  assert.equal(calls.length, before)
  assert.equal(await new ConnectedGmailTransport({ ...connectors, isConnected: async () => false }).available('u'), false)
})

test('P16 · HTTP: la misión guarda la dirección autenticada; preferencia y baja con un botón (el GET no cambia nada)', async () => {
  const context = createServices(loadConfig({ ...env, NEXO_FLAGS: 'email.self=on' }))
  const server = createApp(context.config, undefined, context).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  try {
    const created = await (await fetch(base + '/v1/missions', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'p16-http-mission-0001' },
      body: JSON.stringify({ goal: 'Resume las noticias y mándamelo por email', quality: 'rapida' }) })).json()
    const stored = await context.runner!.read('local-owner', created.id)
    assert.equal(stored?.selfEmail, 'local@localhost')
    const exposed = await (await fetch(base + '/v1/missions/' + created.id)).json()
    assert.equal(JSON.stringify(exposed).includes('local@localhost'), false, 'la dirección no viaja con la misión')
    const me = await (await fetch(base + '/v1/me/email')).json()
    assert.deepEqual([me.mode, me.address, me.subscribed], ['on', 'local@localhost', true])
    const page = await fetch(base + '/v1/email/baja')
    assert.match(await page.text(), /<form method="post" action="\/v1\/email\/baja">/)
    assert.equal((await (await fetch(base + '/v1/me/email')).json()).subscribed, true, 'abrir el enlace no da de baja')
    const done = await fetch(base + '/v1/email/baja', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: base }, body: '' })
    assert.equal(done.status, 200)
    assert.equal((await (await fetch(base + '/v1/me/email')).json()).subscribed, false)
    const back = await fetch(base + '/v1/me/email', { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ subscribed: true }) })
    assert.equal((await back.json()).subscribed, true)
    const foreign = await fetch(base + '/v1/email/baja', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://evil.example' }, body: '' })
    assert.equal(foreign.status, 403, 'otra web no puede darte de baja')
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
})
