import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const worker = readFileSync(new URL('../public/nexo-push.js', import.meta.url), 'utf8')
const mission = 'a'.repeat(64), decision = { id: mission + '.review', version: 3, safeToApprove: true }
function fixture(sessionValid: boolean) {
  const handlers = new Map<string, (event: object) => void>()
  const requests: { url: string; body: string; credentials: string }[] = [], windows: string[] = [], shown: string[][] = []
  runInNewContext(worker, { URL, AbortSignal, fetch: async (url: string, init: { body: string; credentials: string }) => {
    requests.push({ url, ...init })
    return { ok: sessionValid }
  }, self: {
    addEventListener: (name: string, handler: (event: object) => void) => handlers.set(name, handler),
    location: { origin: 'https://nexo.example' },
    registration: { showNotification: (_title: string, options: { actions: { title: string }[] }) => {
      shown.push(Array.from(options.actions, action => action.title))
    } },
    clients: { matchAll: async () => [], openWindow: async (url: string) => windows.push(url) },
  } })
  async function dispatch(name: string, props: object) {
    let pending: Promise<unknown> | undefined
    handlers.get(name)!({ ...props, waitUntil: (work: Promise<unknown>) => { pending = work } })
    await pending
  }
  return { dispatch, requests, windows, shown }
}

test('el service worker ofrece Aprobar y Ver y usa la sesión del navegador y la versión exacta', async () => {
  const { dispatch, requests, windows, shown } = fixture(true)
  const data = { mission, id: '1', decision, title: 'Una misión necesita tu atención' }
  await dispatch('push', { data: { json: () => data } })
  await dispatch('notificationclick', { action: 'approve', notification: { close() {}, data } })
  assert.deepEqual(shown, [['Aprobar', 'Ver']])
  assert.equal(requests[0].url, '/v1/notifications/' + mission + '/1/open')
  assert.equal(requests[1].url, '/v1/decisions/' + decision.id + '/resolve')
  assert.equal(requests[1].credentials, 'same-origin')
  assert.deepEqual(JSON.parse(requests[1].body), { choice: 'approve', version: 3, fromNotification: true })
  assert.deepEqual(windows, [])
})

test('el service worker solo ofrece Ver sin la marca explícita y no intenta aprobar', async () => {
  const { dispatch, requests, windows, shown } = fixture(true)
  const data = { mission, id: '1', decision: { id: decision.id, version: decision.version }, title: 'Atención' }
  await dispatch('push', { data: { json: () => data } })
  await dispatch('notificationclick', { action: 'approve', notification: { close() {}, data } })
  assert.deepEqual(shown, [['Ver']])
  assert.deepEqual(requests.map(request => request.url), ['/v1/notifications/' + mission + '/1/open'])
  assert.deepEqual(windows, ['/chat?m=' + mission])
})

test('si la sesión ya no permite aprobar, abre la misión sin asumir que se aprobó', async () => {
  const { dispatch, windows } = fixture(false)
  await dispatch('notificationclick', { action: 'approve', notification: { close() {}, data: { mission, id: '1', decision } } })
  assert.deepEqual(windows, ['/chat?m=' + mission])
})
