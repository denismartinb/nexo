import assert from 'node:assert/strict'
import test from 'node:test'
import { decide } from './policy.ts'
import { definitions } from './tools/index.ts'
import { fetchPublic, markdown } from './tools/web-fetch.ts'

test('la política rechaza herramientas ajenas y permite shell solo si se habilita', () => {
  assert.equal(decide('Bash').decision, 'deny')
  assert.equal(decide('shell').decision, 'deny')
  assert.equal(decide('shell', { allowShell: true }).decision, 'allow')
  assert.deepEqual(decide('scripted_send', { scripted: true }), { decision: 'ask', risks: ['send'] })
  assert(Object.keys(definitions).every(name => decide(name, { allowShell: true }).decision === 'allow'))
})

test('valida las entradas de herramientas antes de ejecutarlas', () => {
  assert(!definitions.status_set.input.safeParse({ phrase: 'x'.repeat(81) }).success)
  assert(!definitions.plan_update.input.safeParse({ steps: [{ id: 'a', title: 'P', state: 'invalid' }] }).success)
  assert(!definitions.ask_user.input.safeParse({ question: '¿A?', answers: ['Una'] }).success)
  assert(!definitions.artifact_save.input.safeParse({ path: 'dist', title: 'Web', kind: 'execute' }).success)
})

test('rechaza destinos no HTTPS o direcciones directas y convierte HTML sin scripts', async () => {
  for (const url of ['http://www.example.com', 'https://127.0.0.1', 'https://metadata.google.internal:443/#test']) {
    await assert.rejects(fetchPublic(url, new AbortController().signal), /URL HTTPS/)
  }
  assert.equal(markdown('<h1>Precios</h1><script>alert(1)</script><p>A &amp; B</p>'), '# Precios\n\nA & B')
})
