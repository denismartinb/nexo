import assert from 'node:assert/strict'
import test from 'node:test'
import { decide } from './policy.ts'
import { definitions } from './tools/index.ts'
import { fetchPublic, markdown } from './tools/web-fetch.ts'
import type { ToolContext } from './tools/types.ts'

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

test('un gate fallido devuelve el diagnóstico al agente sin publicar ni invitarlo a repetir el mismo bucle', async () => {
  const problems = ['Lighthouse rendimiento 79 < 80.', 'Texto cortado en navegación móvil']
  const ctx = { project: { verify: async () => ({ ok: false, problems }) } } as unknown as ToolContext
  const result = await definitions.artifact_save.execute(ctx, {
    kind: 'web', title: 'Arquitectura', path: 'project', template: 'web',
  }, 'failed-gate')
  assert.equal(result.error, true)
  assert.deepEqual(JSON.parse(result.text).problems, problems)
  assert.match(JSON.parse(result.text).message, /no repitas artifact_save/)
})

test('si la corrección automática no se completa el agente recibe los problemas y la orden de corregir él', async () => {
  const problems = ['Tabla de coste sin desplazamiento en móvil']
  const ctx = { project: { verify: async () => ({ ok: false, problems, reason: 'revision_incomplete' }) } } as unknown as ToolContext
  const result = await definitions.artifact_save.execute(ctx, { kind: 'web', title: 'Coste', path: 'project', template: 'web' }, 'incomplete')
  assert.equal(result.error, true)
  const body = JSON.parse(result.text)
  assert.deepEqual(body.problems, problems)
  assert.match(body.message, /Corrige tú estos problemas editando los archivos de project\//)
  assert.match(body.message, /no se ha cambiado ningún archivo/)
  assert.doesNotMatch(body.message, /Se agotaron/)
  assert.deepEqual(Object.keys(body).sort(), ['message', 'problems'])
})
