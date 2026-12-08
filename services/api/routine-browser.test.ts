// P20 parte 2 · Navegador con la sesión guardada en rutinas desatendidas: solo lee, entra con la contraseña guardada si se
// le permitió y nunca deja nada esperando a nadie.
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { test } from 'node:test'
import { createApp } from './app.ts'
import type { FullBrowserView } from './browser.ts'
import { loadConfig } from './config.ts'
import { rejectUnattendedApproval, unattendedBrowserRefusal, unattendedLogin } from './routine-browser.ts'
import { routineInput } from './routine-schedule.ts'

const browserOnly = new Set(['browser']), withLogin = new Set(['browser', 'login'])
const publicKey = generateKeyPairSync('x25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64url')
const origin = 'https://intranet.example.com'
const frame = (over: Partial<FullBrowserView> = {}) => ({ id: 'm1', phase: 'agent', revision: 4, width: 960, height: 600, url: origin + '/login', title: 'Entrar',
  credential: { id: randomUUID(), origin, publicKey }, ...over }) as FullBrowserView

function worker(next: Partial<FullBrowserView> = {}) {
  const calls: { action: string; input: Record<string, unknown> }[] = []
  return { calls, operation: async (_id: string, action: string, input?: unknown) => {
    calls.push({ action, input: input as Record<string, unknown> })
    return frame({ credential: undefined, url: origin + '/panel', title: 'Panel', ...next })
  } }
}
const vault = (entries: { id: string }[]) => ({ used: [] as string[],
  async list(_uid: string, o: string) { assert.equal(o, origin); return entries },
  async use(_uid: string, id: string) { this.used.push(id); return { username: 'denis', password: 'secreta' } } })

test('P20: en desatendida el navegador solo lee y solo con el permiso', () => {
  for (const kind of ['navigate', 'snapshot', 'scroll', 'click', 'tabs', 'download', 'wait', 'close']) assert.equal(unattendedBrowserRefusal(kind, browserOnly), undefined, kind)
  for (const kind of ['type', 'select', 'upload', 'press', 'request_user']) assert.match(unattendedBrowserRefusal(kind, withLogin)!, /solo lee/, kind)
  assert.match(unattendedBrowserRefusal('navigate', new Set(['gmail']))!, /no tiene permiso/)
  assert.match(unattendedBrowserRefusal('request_credential', browserOnly)!, /volver a entrar/)
  assert.equal(unattendedBrowserRefusal('request_credential', withLogin), undefined)
})

test('P20: entra con la única contraseña guardada para ese origen, cifrada para el navegador', async () => {
  const w = worker(), v = vault([{ id: 'c1' }]), logs: Record<string, unknown>[] = []
  const out = await unattendedLogin({ worker: w, vault: v, uid: 'denis', missionId: 'm1', frame: frame(), grants: withLogin, log: e => logs.push(e) })
  assert.ok('frame' in out && out.frame.title === 'Panel')
  assert.deepEqual(v.used, ['c1'])
  const [call] = w.calls
  assert.equal(call.input.kind, 'submit_credential')
  assert.equal(call.input.origin, origin)
  assert.ok(!JSON.stringify(call.input).includes('secreta'), 'la contraseña viaja cifrada para el navegador, nunca en claro')
  assert.deepEqual(logs, [{ event: 'routine.login', missionId: 'm1', origin, ok: true }])
})

test('P20: sin permiso, sin contraseña, con varias o con código de un solo uso: se omite y se explica', async () => {
  const cases = [
    { grants: browserOnly, entries: [{ id: 'c1' }], f: frame(), want: /volver a entrar/, reason: 'sin_permiso' },
    { grants: withLogin, entries: [], f: frame(), want: /guarda su contraseña/, reason: 'sin_contrasena' },
    { grants: withLogin, entries: [{ id: 'a' }, { id: 'b' }], f: frame(), want: /una sola contraseña/, reason: 'varias' },
    { grants: withLogin, entries: [{ id: 'c1' }], f: frame({ credential: { id: randomUUID(), origin, publicKey, fieldRef: randomUUID(), expiresAt: Date.now() + 60_000 } }), want: /código/, reason: 'codigo' },
  ]
  for (const c of cases) {
    const w = worker(), v = vault(c.entries), logs: Record<string, unknown>[] = []
    const out = await unattendedLogin({ worker: w, vault: v, uid: 'denis', missionId: 'm1', frame: c.f, grants: c.grants, log: e => logs.push(e) })
    assert.ok('refusal' in out && c.want.test(out.refusal), c.reason)
    assert.deepEqual(w.calls.map(call => call.input.kind), ['skip_credential'], 'la petición no se queda abierta')
    assert.deepEqual(v.used, [], 'no se usa ninguna contraseña')
    assert.equal(logs[0].reason, c.reason)
  }
})

test('P20: una aprobación en la web se rechaza en el navegador y se explica', async () => {
  const approval = { id: randomUUID(), target: 'https://tienda.example.com', label: 'Comprar', fields: [] }
  const w = worker()
  const out = await rejectUnattendedApproval(w, 'm1', frame({ phase: 'approval', credential: undefined, approval }))
  assert.match(out.refusal, /aprobación/)
  assert.deepEqual(w.calls[0].input, { kind: 'decision', id: approval.id, choice: 'reject', revision: 4 })
  // Si el marco no trae la aprobación, se pide antes de rechazarla.
  const w2 = { calls: [] as string[], operation: async (_id: string, action: string, input?: unknown) => {
    w2.calls.push(action + ':' + ((input as { kind?: string })?.kind ?? ''))
    return frame({ phase: 'approval', credential: undefined, approval })
  } }
  await rejectUnattendedApproval(w2, 'm1', frame({ phase: 'approval', credential: undefined }))
  assert.deepEqual(w2.calls, ['approval:', 'control:decision'])
})

test('P20: la rutina guarda la web solo con el permiso «browser»; «login» exige «browser»', async () => {
  assert.ok(!routineInput.safeParse({ title: 'x', instruction: 'y', trigger: { kind: 'cron', expression: '0 8 * * *' }, grants: ['login'] }).success)
  assert.ok(!routineInput.safeParse({ title: 'x', instruction: 'y', trigger: { kind: 'cron', expression: '0 8 * * *' }, grants: ['browser'], browserUrl: 'http://intranet.example.com' }).success)
  const server = createApp(loadConfig({ NEXO_AUTH_MODE: 'local', NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_ENGINE: 'runner',
    NPM_REGISTRY: 'https://nexo-agente-npm-proxy.nexo-agente-runner.svc.cluster.local:8443',
    NEXO_RUNNER_STORE_URL: 'https://nexo-agente-api.nexo-agente-runner.svc.cluster.local:8443' })).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const send = (method: string, path: string, body: unknown) => fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  try {
    const draft = { title: 'Panel', instruction: 'Cada mañana mira el panel de la intranet', trigger: { kind: 'cron', expression: '0 8 * * *' } }
    assert.equal((await send('POST', '/v1/routines', { ...draft, grants: ['browser'] })).status, 400, 'sin web no hay navegador')
    const created = await (await send('POST', '/v1/routines', { ...draft, grants: ['browser', 'login'], browserUrl: origin + '/panel' })).json()
    assert.deepEqual([created.browserUrl, created.grants], [origin + '/panel', ['browser', 'login']])
    // Editar sin traer permisos ni web los conserva; quitar el permiso quita la web.
    const kept = await (await send('PATCH', '/v1/routines/' + created.id, { ...draft, title: 'Panel diario' })).json()
    assert.equal(kept.browserUrl, origin + '/panel')
    const dropped = await (await send('PATCH', '/v1/routines/' + created.id, { ...draft, grants: ['gmail'] })).json()
    assert.equal(dropped.browserUrl, undefined)
    assert.deepEqual(dropped.grants, ['gmail'])
    assert.equal((await send('POST', '/v1/routines', { ...draft, grants: ['gmail'], browserUrl: origin })).status, 201)
    const listed = await (await fetch(base + '/v1/routines')).json() as { title: string; browserUrl?: string }[]
    assert.ok(listed.every(r => r.browserUrl === undefined), 'sin el permiso no se guarda la web')
  } finally { server.close() }
})
