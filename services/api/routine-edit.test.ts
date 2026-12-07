import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { previewRoutineEdit } from './routine-edit.ts'
import { routineInput } from './routine-schedule.ts'
import { test } from './test-fixture.ts'

const current = routineInput.parse({ title: 'Precio del Bitcoin', instruction: 'Consulta el precio del Bitcoin en USD y EUR.',
  timezone: 'America/Bogota', trigger: { kind: 'interval', everyMinutes: 5 } })

test('la propuesta cambia sólo lo pedido y conserva tarea, nombre y zona horaria', async () => {
  const result = await previewRoutineEdit({ prompt: async () => JSON.stringify({ changes: { trigger: { kind: 'cron', expression: '0 9 * * 1-5' } } }) }, current, 'Sólo de lunes a viernes a las 9')
  assert.deepEqual(result, { ...current, trigger: { kind: 'cron', expression: '0 9 * * 1-5' } })
  assert.equal(current.trigger.kind, 'interval')
})

test('no acepta campos de ejecución, intervalos fuera de rango ni horarios inválidos del modelo', async () => {
  for (const changes of [{ active: false }, { trigger: { kind: 'interval', everyMinutes: 0 } },
    { trigger: { kind: 'cron', expression: '0 28 * * *' } }, { timezone: 'Nowhere/Unknown' }, {}]) {
    let calls = 0
    await assert.rejects(previewRoutineEdit({ prompt: async () => { calls++; return JSON.stringify({ changes }) } }, current, 'Cámbiala'), /Concreta qué quieres cambiar/)
    assert.equal(calls, 2)
  }
})

test('una petición ambigua solicita precisión sin aplicar valores inventados', async () => {
  await assert.rejects(previewRoutineEdit({ prompt: async () => JSON.stringify({ question: '¿A qué hora quieres que se ejecute?' }) }, current, 'Hazlo más tarde'), /¿A qué hora/)
})

test('HTTP: preparar cambios no guarda, no crea misiones y conserva el aviso por correo al confirmar', async () => {
  const server = createApp(loadConfig({ NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_AUTH_MODE: 'local' })).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const get = async (path: string) => (await fetch(origin + path)).json()
  const send = (path: string, body: unknown, method = 'POST') => fetch(origin + path, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  try {
    const { rule } = await (await send('/v1/automations', { title: current.title, trigger: { kind: 'schedule', everyMinutes: 10080 },
      action: { kind: 'notice', text: current.instruction, email: 'test@example.org' } })).json()
    await send('/v1/automations/' + rule.id + '/state', { active: false })
    const before = await get('/v1/routines')
    const missions = await get('/v1/timeline')
    const prepared = await send('/v1/routines/' + rule.id + '/preview', { text: 'Cámbiala a cada 10 minutos' })
    assert.equal(prepared.status, 200)
    const proposed = await prepared.json()
    assert.deepEqual(proposed.trigger, { kind: 'interval', everyMinutes: 10 })
    assert.deepEqual(await get('/v1/routines'), before)
    assert.deepEqual(await get('/v1/timeline'), missions)
    assert.equal((await send('/v1/routines/11111111-1111-4111-8111-111111111111/preview', { text: 'Cada 10 minutos' })).status, 404)
    assert.equal((await send('/v1/routines/' + rule.id + '/preview', { text: '' })).status, 400)
    const saved = await send('/v1/routines/' + rule.id, proposed, 'PATCH')
    assert.equal(saved.status, 200)
    const updated = await saved.json()
    assert.equal(updated.id, rule.id)
    assert.equal(updated.active, false)
    assert.deepEqual(updated.action, rule.action)
    assert.equal((await get('/v1/routines')).length, before.length)
    assert.deepEqual(await get('/v1/routines/' + rule.id + '/runs'), [])
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
