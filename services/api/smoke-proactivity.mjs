import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'

const base = new URL(process.env.NEXO_RUN_URL)
assert.equal(base.protocol, 'https:')
assert.ok(process.env.ID_TOKEN, 'Proporciona un token de identidad para Cloud Run.')
const auth = { Authorization: 'Bearer ' + process.env.ID_TOKEN }
const hooks = new URL(process.env.NEXO_CALLBACK_URL ?? base)
assert.equal(hooks.protocol, 'https:')
assert.ok(hooks.origin === base.origin || process.env.CALLBACK_ID_TOKEN, 'Falta el token IAM para callbacks.')
const hookAuth = hooks.origin === base.origin ? auth : { Authorization: 'Bearer ' + process.env.CALLBACK_ID_TOKEN }
async function api(path, { data, headers, status = 200, hook = false } = {}) {
  const body = data === undefined ? undefined : typeof data === 'string' ? data : JSON.stringify(data)
  const res = await fetch(new URL(path, hook ? hooks : base), {
    method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(15000), body,
    headers: { ...(hook ? hookAuth : auth), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
  })
  assert.equal(res.status, status, path)
  if (res.headers.get('content-type')?.includes('application/json')) return res.json()
}

const prefix = 'Smoke fase 2 ' + randomUUID()
const url = process.env.NEXO_MONITOR_URL ?? 'https://example.com/'
const definitions = [
  { kind: 'schedule', everyMinutes: 1 },
  { kind: 'monitor', everyMinutes: 1, url, format: 'html', path: '', expected: process.env.NEXO_MONITOR_EXPECTED ?? 'Example Domain' },
  { kind: 'webhook' },
]
const created = []
try {
  await api('/v1/agenda')
  for (const trigger of definitions) {
    const title = prefix + ' ' + trigger.kind
    const result = await api('/v1/automations', { status: 201, data: {
      title, trigger, action: { kind: 'mission', goal: 'Redacta una frase breve sobre cómo ordenar tareas. No publiques ni contactes con terceros.' },
    } })
    const id = result.rule.id
    created.push({ id, title, kind: trigger.kind })
    if (trigger.kind !== 'webhook') continue
    assert.ok(result.signingKey)
    const body = '{"smoke":true}'
    const timestamp = String(Math.floor(Date.now() / 1000))
    const event = 'smoke-' + randomUUID()
    const signature = 'sha256=' + createHmac('sha256', result.signingKey).update(timestamp + '.' + event + '.' + body).digest('hex')
    const path = '/hooks/v1/' + id
    const headers = { 'X-Nexo-Timestamp': timestamp, 'X-Nexo-Event': event, 'X-Nexo-Signature': signature }
    const denied = await fetch(new URL(path, hooks), { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body,
      signal: AbortSignal.timeout(15000) })
    assert.ok([401, 403].includes(denied.status), 'Un webhook no debe admitir acceso anónimo.')
    await api(path, { data: body, headers: { ...headers, 'X-Nexo-Signature': 'invalida' }, status: 401, hook: true })
    for (let i = 0; i < 2; i++) await api(path, { data: body, headers, status: 202, hook: true })
  }
  const verified = new Set()
  const deadline = Date.now() + 180_000
  while (Date.now() < deadline && verified.size < created.length) {
    const agenda = await api('/v1/agenda')
    for (const rule of created.filter(rule => !verified.has(rule.id))) {
      const matches = agenda.recent.filter(run => run.ruleId === rule.id && run.state === 'fired' && run.missionId)
      if (!matches.length) continue
      if (rule.kind === 'webhook') assert.equal(matches.length, 1)
      const mission = await api('/v1/missions/' + matches[0].missionId)
      assert.equal(mission.id, matches[0].missionId)
      await api('/v1/automations/' + rule.id + '/state', { data: { active: false } })
      verified.add(rule.id)
      console.log(rule.kind + ': misión persistida y visible en la agenda.')
    }
    if (verified.size < created.length) await wait(5000)
  }
  assert.equal(verified.size, definitions.length, 'Disparos verificados: ' + verified.size)
} finally {
  await Promise.all(created.map(({ id }) => api('/v1/automations/' + id + '/state', { data: { active: false } })
    .catch(() => { console.error('No se pudo pausar la regla de prueba ' + id); process.exitCode = 1 })))
}
