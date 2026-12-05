import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { Session } from './session.mjs'

const profile = await mkdtemp('/tmp/nexo-auth-preview-')
const session = new Session({ command: process.env.NEXO_CLAUDE_CLI ?? resolve('node_modules/.bin/claude'), profile })
try {
  assert.equal((await session.status()).state, 'disconnected')
  let state = await session.start()
  for (let i = 0; i < 20 && state.state === 'connecting' && !state.url; i++) {
    await wait(500)
    state = await session.status()
  }
  assert.equal(state.state, 'connecting')
  assert.equal(new URL(state.url).origin, 'https://claude.ai')
  assert.equal(state.canSubmit, false)
  console.log('Claude CLI oficial: URL de autorización generada; no se abrió la URL ni se envió código.')
} finally {
  await session.disconnect()
  await rm(profile, { recursive: true, force: true })
}
