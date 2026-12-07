import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../public/nexo-sw.js', import.meta.url), 'utf8')

test('el worker solo ofrece y ejecuta Aprobar para decisiones marcadas como seguras', async () => {
  const handlers = new Map<string, (event: unknown) => void>()
  let actions: { action: string }[] = []
  const requests = new Map<string, unknown>()
  const opened: string[] = []
  let conflict = false
  runInNewContext(source, {
    AbortSignal, URL,
    fetch: async (path: string, init: RequestInit) => {
      requests.set(path, JSON.parse(String(init.body)))
      return conflict && path.endsWith('/resolve') ? { ok: false, status: 409 } : { ok: true }
    },
    self: {
      addEventListener: (type: string, handler: (event: unknown) => void) => handlers.set(type, handler),
      registration: { showNotification: async (_: string, options: { actions: typeof actions }) => { actions = options.actions } },
      location: { origin: 'https://nexo.example' },
      clients: { matchAll: async () => [], openWindow: async (path: string) => { opened.push(path) } },
    },
  })
  function dispatch(type: string, event: object) {
    let done: Promise<unknown> | undefined
    handlers.get(type)?.({ ...event, waitUntil: (promise: Promise<unknown>) => { done = promise } })
    assert.ok(done)
    return done
  }
  const mission = 'a'.repeat(64)
  const decision = { id: mission + '.draft', version: 1 }
  const payload = { mission, id: '1', title: 'Tu misión necesita atención', decision }
  const resolve = '/v1/decisions/' + decision.id + '/resolve'
  await dispatch('push', { data: { json: () => payload } })
  assert.equal(actions.map(item => item.action).join(','), 'view')
  await dispatch('notificationclick', { action: 'approve', notification: { close() {}, data: payload } })
  assert.equal(requests.has(resolve), false)
  assert.deepEqual(opened, ['/chat?m=' + mission])
  const safe = { ...payload, decision: { ...decision, safeToApprove: true } }
  await dispatch('push', { data: { json: () => safe } })
  assert.equal(actions.map(item => item.action).join(','), 'approve,view')
  await dispatch('notificationclick', { action: 'approve', notification: { close() {}, data: safe } })
  assert.deepEqual(requests.get(resolve), { choice: 'approve', version: 1, fromNotification: true })
  conflict = true
  await dispatch('notificationclick', { action: 'approve', notification: { close() {}, data: safe } })
  assert.equal(opened.at(-1), '/chat?m=' + mission + '&aviso=aprobacion-cambio')
})
