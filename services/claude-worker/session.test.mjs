import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { officialUrl, Session } from './session.mjs'

const url = 'https://claude.ai/oauth/authorize?' + 'abcdefgh'.repeat(5)

function fixture(allowCodes) {
  let now = 0
  const writes = []
  const session = new Session({ command: '/fake/claude', profile: '/tmp/nexo-fake-profile-test', allowCodes, ttl: 7000, now: () => now,
    launch(command) {
      const child = new EventEmitter()
      child.stdout = new PassThrough()
      child.stderr = new PassThrough()
      child.stdin = new PassThrough()
      child.stdin.on('data', data => writes.push(data.toString()))
      child.kill = () => child.emit('close', 0)
      queueMicrotask(() => {
        if (command.endsWith('/script')) {
          child.stdout.write('URL: ' + url.slice(0, 54))
          child.stdout.write(url.slice(54) + '\r\n')
        } else {
          child.stdout.write('{"loggedIn":false}')
          child.emit('close', 1)
        }
      })
      return child
    },
  })
  return { writes, session, expire: () => { now = 8000 } }
}

test('solo detecta la URL exacta del proveedor, incluso si la terminal la presenta como hipervínculo', () => {
  assert.equal(officialUrl('\x1b]8;;' + url + '\x07'), url)
  assert.equal(officialUrl(url.replace('claude.ai', 'claude.ai.example.org')), undefined)
  assert.equal(officialUrl(url.replace('/authorize', '/unexpected')), undefined)
})

test('el código ficticio se entrega una vez al stdin y no figura en el estado', async () => {
  const { session, writes } = fixture(true)
  const ready = await session.start()
  assert.equal(ready.url, url)
  assert.throws(() => session.submit('otro-intento', 'FICTICIO-1'))
  assert.throws(() => session.submit(ready.attempt, 'inválido\r'))
  session.submit(ready.attempt, 'FICTICIO-1')
  assert.throws(() => session.submit(ready.attempt, 'FICTICIO-2'))
  assert.deepEqual(writes, ['FICTICIO-1\r'])
  const state = await session.status()
  assert.equal(state.url, undefined)
  assert.equal(JSON.stringify(state).includes('FICTICIO'), false)
  assert.equal((await session.disconnect()).state, 'disconnected')
})

test('la vista previa rechaza códigos y un intento caducado no los recibe', async () => {
  for (const enabled of [false, true]) {
    const { session, writes, expire } = fixture(enabled)
    const { attempt } = await session.start()
    expire()
    assert.throws(() => session.submit(attempt, 'FICTICIO-1'))
    assert.equal(writes.length, 0)
    await session.disconnect()
  }
})
