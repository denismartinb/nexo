import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import type { Email } from './email.ts'
import type { Mission, Node } from './mission.ts'
import { MemoryNotifications, Notifications, pushSubscription } from './notifications.ts'
import type { ApiContext } from './services.ts'
import { createServices } from './services.ts'
import { RunnerService } from './runner-service.ts'

const id = 'a'.repeat(64), decision = { id: id + '.review', stepId: 'review', version: 1, expiresAt: 99_999_999 }
const preparation: Node = { id: 'review', title: 'Revisión privada', instruction: 'Revisa el borrador privado.',
  tool: 'review', risks: ['personal_data'], dependsOn: [] }
const subscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/test',
  keys: { p256dh: Buffer.from([4, ...Array(64).fill(1)]).toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') },
}
function setup(subscribed = true) {
  let clock = 0
  const sent: unknown[] = [], email: Email[] = []
  const draft: Mission = { id, userId: 'actor', goal: 'No compartir', notificationEmail: 'actor@example.org',
    state: 'waiting', requestHash: id, createdAt: 0, nextRunAt: null, attempts: 0,
    plan: [{ version: 1, reason: 'Preparación', nodes: [{ ...preparation }] }], steps: { review: { state: 'waiting' } }, chat: [], decisions: [{ ...decision }],
    events: [{ id: 1, at: 0, type: 'decision.requested', detail: 'review' }] }
  const notifications = new Notifications(new MemoryNotifications(), { read: async () => draft }, { async send(message) {
    email.push(message); return 'sent'
  } }, 'https://example.org', subscribed ? { publicKey: 'public', async send(_sub, message) { sent.push(message) } } : undefined, () => clock)
  return { draft, notifications, sent, email, time: (at: number) => { clock = at } }
}

test('el callback de push barre avisos sin arrancar misiones ni rutinas', async () => {
  const config = loadConfig({ NODE_ENV: 'test', NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted',
    NEXO_ENTRYPOINT: 'callbacks', NEXO_NOTIFICATION_ORIGIN: 'https://example.org' })
  const context = createServices(config)
  let sweeps = 0, work = 0
  const original = { sweep: context.notifications.sweep, due: context.store.due, automation: context.automations.sweep }
  context.notifications.sweep = async () => { sweeps++ }
  context.store.due = async () => { work++; return [] }
  context.automations.sweep = async () => { work++ }
  const server = createApp(config, undefined, context).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/internal/notifications/sweep'
  try {
    assert.equal((await fetch(url, { method: 'POST' })).status, 204)
    assert.equal(sweeps, 1)
    assert.equal(work, 0)
    assert.equal((await fetch(url)).status, 404)
    assert.equal(sweeps, 1)
  } finally {
    context.notifications.sweep = original.sweep
    context.store.due = original.due
    context.automations.sweep = original.automation
    server.close()
    await once(server, 'close')
  }
})

test('agrupa por misión, no duplica el push y reserva la aprobación para la versión publicada', async () => {
  const { notifications, draft, sent, time } = setup()
  await notifications.subscribe('actor', subscription)
  await Promise.all([notifications.capture(draft), notifications.capture(draft)])
  assert.deepEqual(sent, [{ mission: id, id: '1', title: 'Una misión necesita tu atención', decision: { id: decision.id, version: 1, safeToApprove: true } }])
  draft.state = 'completed'
  draft.events.push({ id: 2, at: 1, type: 'mission.completed' })
  time(1)
  await notifications.capture(draft)
  time(119_999)
  await notifications.sweep()
  assert.equal(sent.length, 1)
  time(120_000)
  await notifications.sweep()
  assert.equal(sent.length, 2)
})

test('el modo de avisos persiste y filtra las entregas sin alterar las preferencias', async () => {
  for (const mode of ['important', 'none'] as const) {
    const { notifications, draft, sent, email, time } = setup()
    await notifications.subscribe('actor', subscription)
    await notifications.mode('actor', mode)
    assert.equal((await notifications.settings('actor')).mode, mode)
    assert.equal((await notifications.settings('actor')).preferences.completed, true)
    await notifications.capture(draft)
    draft.state = 'completed'
    draft.events.push({ id: 2, at: 1, type: 'mission.completed' })
    time(1)
    await notifications.capture(draft)
    time(120_000)
    await notifications.sweep()
    assert.deepEqual(sent, mode === 'important' ? [{ mission: id, id: '1', title: 'Una misión necesita tu atención', decision: { id: decision.id, version: 1, safeToApprove: true } }] : [])
    assert.deepEqual(email, [])
  }
})

test('los hitos de Runner se agrupan hasta las 08:00 locales y respetan el modo global', async () => {
  let now = Date.parse('2026-03-28T21:15:00Z')
  const sent: unknown[] = []
  const uid = 'hitos'
  const hour = () => now
  const data = new MemoryNotifications()
  const notifications: Notifications = new Notifications(data, { read: async () => undefined }, { send: async () => 'sent' },
    'https://example.org', { publicKey: 'public', async send(_sub, message) { sent.push(message) } },
    hour, (uid, id) => runner.read(uid, id), async () => 'Europe/Madrid')
  const runner = new RunnerService(loadConfig({ NEXO_STORE: 'memory', NEXO_AUTH_MODE: 'local', NEXO_MODEL: 'scripted' }), {
    async enqueue() {}, async create() {}, async delete() { return true },
  }, hour, { notify: mission => notifications.captureRunner(mission) })
  await notifications.subscribe(uid, subscription)
  const mission = await runner.create(uid, 'long-notification', { goal: 'Prueba de hitos', quality: 'rapida', attachments: [] })
  const launch = { userId: uid, missionId: mission.id, seq: mission.launchSeq }
  await runner.checkpoint(launch, mission.jobToken!, { checkpointId: 'long', events: [
    { type: 'mission.display', display: 'plan', estimatedSeconds: 3600 },
  ] })
  const milestone = (id: string, text: string) => runner.checkpoint(launch, mission.jobToken!, { checkpointId: id, events: [
    { type: 'mission.milestone', milestone: { id, text, tone: 'ok' } },
  ] })
  await milestone('one', 'Llegó la primera respuesta')
  now += 60_000
  await milestone('two', 'Llegó la segunda respuesta')
  await milestone('two', 'Llegó la segunda respuesta')
  assert.deepEqual(sent, [])
  const wake = Date.parse('2026-03-29T06:00:00Z')
  now = wake - 1
  await notifications.sweep()
  assert.deepEqual(sent, [])
  now = wake
  await notifications.sweep()
  assert.equal(sent.length, 1)
  assert.match(JSON.stringify(sent[0]), /Llegó la segunda respuesta\.?.*2 novedades/)
  await notifications.mode(uid, 'important')
  now += 180_000
  await milestone('three', 'No se notifica en Solo OK')
  await notifications.sweep()
  assert.equal(sent.length, 1)
})

test('una publicación o un navegador no incluyen una acción de aprobación en el push', async () => {
  for (const tool of ['project-release', 'browser'] as const) {
    const { notifications, draft, sent } = setup()
    draft.plan[0].nodes[0] = { ...preparation, tool }
    await notifications.subscribe('actor', subscription)
    await notifications.capture(draft)
    assert.deepEqual(sent, [{ mission: id, id: '1', title: 'Una misión necesita tu atención' }])
  }
})

test('resolver desde un aviso comprueba en la transacción el tipo, la vigencia y la versión actual', async () => {
  const config = loadConfig({ NODE_ENV: 'test', NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted' })
  const { draft } = setup()
  draft.userId = 'local-owner'
  draft.decisions[0].expiresAt = Date.now() + 60_000
  const context: ApiContext = createServices(config)
  const server = createApp(config, undefined, context).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const resolve = (version: number) => fetch('http://127.0.0.1:' + (server.address() as AddressInfo).port +
    '/v1/decisions/' + decision.id + '/resolve', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ choice: 'approve', version, fromNotification: true }),
  })
  const seed = (mission: Mission) => context.store.change(id, () => ({ value: undefined, mission }))
  try {
    await seed({ ...draft, plan: [{ ...draft.plan[0], nodes: [{ ...preparation, tool: 'project-release' }] }] })
    assert.equal((await resolve(1)).status, 409)
    assert.equal((await context.store.read(id))?.decisions[0].choice, undefined)
    await seed({ ...draft, plan: [...draft.plan, { ...draft.plan[0], version: 2 }] })
    assert.equal((await resolve(1)).status, 409)
    await seed({ ...draft, decisions: [{ ...draft.decisions[0], expiresAt: 0 }] })
    assert.equal((await resolve(1)).status, 409)
    await seed(draft)
    assert.equal((await resolve(2)).status, 409)
    assert.equal((await context.store.read(id))?.decisions[0].choice, undefined)
    assert.equal((await resolve(1)).status, 200)
    assert.equal((await context.store.read(id))?.decisions[0].choice, 'approve')
    assert.equal((await resolve(1)).status, 409)
  } finally {
    server.close()
    await once(server, 'close')
  }
})

test('solo el titular puede confirmar la apertura; el correo sale a los 30 minutos si no se abrió', async () => {
  const first = setup()
  const second = setup()
  for (const { notifications, draft } of [first, second]) {
    await notifications.subscribe('actor', subscription)
    await notifications.capture(draft)
  }
  await first.notifications.opened('other', id, '1')
  await second.notifications.opened('actor', id, '1')
  first.time(1_799_999)
  await first.notifications.sweep()
  assert.equal(first.email.length, 0)
  first.time(1_800_000); second.time(1_800_000)
  await Promise.all([first.notifications.sweep(), second.notifications.sweep()])
  assert.equal(first.email.length, 1)
  assert.equal(first.email[0].body, 'https://example.org/chat?m=' + id)
  assert.equal(second.email.length, 0)
})

test('el correo inmediato sin push respeta las preferencias y no admite destinos push arbitrarios', async () => {
  assert.equal(pushSubscription.safeParse(subscription).success, true)
  assert.equal(pushSubscription.safeParse({ ...subscription, endpoint: 'https://fcm.googleapis.com.ejemplo.com/' }).success, false)
  const { notifications, draft, email } = setup(false)
  await notifications.preference('actor', 'completed', false)
  await notifications.capture(draft)
  assert.equal(email.length, 1)
  draft.state = 'completed'
  draft.events.push({ id: 2, at: 1, type: 'mission.completed' })
  await notifications.capture(draft)
  assert.equal(email.length, 1)
})
