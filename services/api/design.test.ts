import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'

test('el cartel guarda marcos y notas por revisión conservando las versiones antiguas', async () => {
  const app = createApp(loadConfig({ NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_AUTH_MODE: 'local' }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  function post(path: string, body: object) {
    return fetch(origin + path, { method: 'POST', headers: {
      'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID(),
    }, body: JSON.stringify(body) })
  }
  try {
    const started = await post('/v1/missions', { goal: 'Diseña un cartel para la inauguración', model: 'scripted', design: true })
    assert.equal(started.status, 202)
    const path = '/v1/missions/' + (await started.json()).id
    for (let attempt = 0; attempt < 100; attempt++) {
      if ((await (await fetch(origin + path)).json()).state === 'completed') break
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    const first = await post(path + '/design', { version: 0 })
    assert.equal(first.status, 201)
    const original = await first.json()
    assert.ok(!('frame' in original) && !('notes' in original))

    const frame = [{ x: 0.1, y: 0.1, width: 0.8, height: 0.8 }]
    const notes = [{ x: 0.25, y: 0.5, text: 'Revisar el título' }]
    for (const invalid of [
      { frame: [{ ...frame[0], x: 0.5 }] },
      { frame: [{ ...frame[0], height: 0 }] },
      { frame: Array(11).fill(frame[0]) },
      { notes: [{ ...notes[0], x: null }] },
      { notes: [{ ...notes[0], y: -0.1 }] },
      { notes: [{ ...notes[0], text: 'a'.repeat(121) }] },
      { notes: [{ ...notes[0], text: ' ' }] },
      { notes: [{ ...notes[0], extra: true }] },
      { notes: Array(11).fill(notes[0]) },
    ]) assert.equal((await post(path + '/design', { version: 1, ...invalid })).status, 400)
    const annotated = await post(path + '/design', { version: 1, frame, notes })
    assert.equal(annotated.status, 201)
    const second = await annotated.json()
    assert.deepEqual(second.frame, frame)
    assert.deepEqual(second.notes, notes)
    assert.equal((await post(path + '/design', { version: 1, notes: [] })).status, 409)
    const appearance = await post(path + '/design', { version: 2, titleSize: 42 })
    assert.equal(appearance.status, 201)
    const third = await appearance.json()
    assert.equal(third.titleSize, 42)
    assert.deepEqual(third.notes, notes)
    assert.deepEqual(third.frame, frame)
    assert.equal((await post(path + '/chat', { text: 'Cambia el fondo a rojo' })).status, 200)
    const { revisions } = await (await fetch(origin + path + '/design')).json()
    assert.deepEqual(revisions.slice(0, 3), [original, second, third])
    assert.deepEqual(revisions[3].notes, notes)
    assert.deepEqual(revisions[3].frame, frame)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
