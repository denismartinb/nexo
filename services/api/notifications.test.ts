import assert from 'node:assert/strict'
import test from 'node:test'
import type { Email } from './email.ts'
import type { Mission } from './mission.ts'
import { MemoryNotifications, Notifications, pushSubscription } from './notifications.ts'

const id = 'a'.repeat(64), decision = { id: id + '.review', stepId: 'review', version: 1, expiresAt: 99_999_999 }
const subscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/test',
  keys: { p256dh: Buffer.from([4, ...Array(64).fill(1)]).toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') },
}
function setup(subscribed = true) {
  let clock = 0
  const sent: unknown[] = [], email: Email[] = []
  const draft: Mission = { id, userId: 'actor', goal: 'No compartir', notificationEmail: 'actor@example.org',
    state: 'waiting', requestHash: id, createdAt: 0, nextRunAt: null, attempts: 0, plan: [], steps: {}, chat: [], decisions: [decision],
    events: [{ id: 1, at: 0, type: 'decision.requested', detail: 'review' }] }
  const notifications = new Notifications(new MemoryNotifications(), { read: async () => draft }, { async send(message) {
    email.push(message); return 'sent'
  } }, 'https://example.org', subscribed ? { publicKey: 'public', async send(_sub, message) { sent.push(message) } } : undefined, () => clock)
  return { draft, notifications, sent, email, time: (at: number) => { clock = at } }
}

test('agrupa por misión, no duplica el push y reserva la aprobación para la versión publicada', async () => {
  const { notifications, draft, sent, time } = setup()
  await notifications.subscribe('actor', subscription)
  await Promise.all([notifications.capture(draft), notifications.capture(draft)])
  assert.deepEqual(sent, [{ mission: id, id: '1', title: 'Una misión necesita tu atención', decision: { id: decision.id, version: 1 } }])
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
