import assert from 'node:assert/strict'
import { test } from 'node:test'
import { request, userChangedEvent } from './client.ts'

test('una respuesta de otra identidad no llega a la caché hasta revalidar la sesión', async () => {
  const originalFetch = globalThis.fetch
  const originalWindow = globalThis.window
  const events = new EventTarget()
  Object.assign(globalThis, { window: events })
  let user = 'alice', changed = 0
  events.addEventListener(userChangedEvent, () => changed++)
  globalThis.fetch = async () => new Response(JSON.stringify({ user }), {
    headers: { 'Content-Type': 'application/json', 'X-Nexo-User': user },
  })
  try {
    await request('health')
    assert.deepEqual(await request('missions'), { user: 'alice' })
    user = 'bob'
    await assert.rejects(request('missions'), /sesión ha cambiado/)
    assert.equal(changed, 1)
    await request('health')
    assert.deepEqual(await request('missions'), { user: 'bob' })
  } finally { globalThis.fetch = originalFetch; Object.assign(globalThis, { window: originalWindow }) }
})
