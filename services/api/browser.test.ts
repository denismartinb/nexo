import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BrowserLoginNeeded, BrowserWaiting, operate, type BrowserView } from './browser.ts'
import { browserTarget, wantsLogin } from './browser-intent.ts'
import { FullBrowserLogin } from './browser-full-login.ts'
import { Problem } from './mission.ts'

const observation: BrowserView = { id: 'test', revision: 1, phase: 'agent', expiresAt: 0,
  url: 'https://example.com/', title: 'Example', text: 'Example', jpeg: 'abc', fields: [], forms: [] }

test('enruta acciones con sitio explícito sin confundir guías, correo o consultas de precios', () => {
  assert.equal(browserTarget('haz login en movistar.es'), 'https://movistar.es/')
  assert.equal(browserTarget('Inicia sesión en movistar.es siguiendo la guía de https://example.com'), 'https://movistar.es/')
  assert.equal(browserTarget('Haz login donde indica la guía de https://example.com'), undefined)
  assert.throws(() => browserTarget('Haz login en movistar.es/#acceso'), { status: 400 })
  assert.equal(browserTarget('Por favor, abre https://www.example.com/ayuda.'), 'https://www.example.com/ayuda')
  assert.equal(browserTarget('Rellena el formulario en example.com/acceso'), 'https://example.com/acceso')
  assert.equal(browserTarget('¿Cómo iniciar sesión en movistar.es?'), undefined)
  assert.equal(browserTarget('Dime los precios del fútbol de movistar.es'), undefined)
  assert.equal(browserTarget('Envía un correo a a@example.com'), undefined)
  assert.equal(wantsLogin('Inicia sesión en Movistar'), true)
  for (const goal of ['Abre http://example.com/', 'Abre https://127.0.0.1/', 'Abre https://user:pass@example.com/', 'Abre https://example.com/?token=123']) {
    assert.throws(() => browserTarget(goal), { status: 400 })
  }
})

test('pausa en el formulario observado sin mostrarlo al modelo ni escribir en la página', async () => {
  const worker = {
    open: async () => ({ ...observation, url: 'https://example.com/login', title: 'Inicio de sesión', forms: [{ index: 0, method: 'post', target: 'https://example.com/login' }] }),
    action: async () => assert.fail('No se rellena, prepara ni envía el formulario'),
  }
  await assert.rejects(operate(worker, { prompt: async () => assert.fail('No se comparte el acceso con el modelo') },
    'test', 'https://example.com/login', 'Haz login en example.com/login'), BrowserLoginNeeded)
})

test('el operador entrega una captura al modelo y pausa al preparar el formulario', async () => {
  await assert.rejects(operate({
    open: async () => observation,
    action: async (_id, actor, action) => {
      assert.equal(actor, 'agent')
      assert.deepEqual(action, { kind: 'prepare', index: 0, revision: 1 })
      return { ...observation, phase: 'approval', revision: 2 }
    },
  }, { prompt: async (_system, input, json, jpeg) => {
    assert.equal(jpeg, 'abc')
    assert.equal(json, true)
    assert.equal((input as { observation: { title: string } }).observation.title, 'Example')
    return '{"kind":"prepare","index":0}'
  } }, 'test', observation.url, 'Rellenar y preparar un formulario'), BrowserWaiting)
})

test('el modelo no puede aprobar ni enviar', async () => {
  await assert.rejects(operate({
    open: async () => observation,
    action: async () => assert.fail('No debe llegar al worker'),
  }, { prompt: async () => '{"kind":"decision","choice":"approve"}' }, 'test', observation.url, 'Aprobar'))
})

test('FULL verifica disponibilidad y espera autorización sin enviar credenciales antes de detectar el formulario', async () => {
  const id = 'a'.repeat(64), uid = 'pilot', approval = { id: crypto.randomUUID(), target: observation.url, fields: [] }
  const url = 'https://www.example.com/'
  let current = { ...observation, id, url, revision: 3, tree: '  button Identifícate [ref=18]' }
  let healthy = false
  const full = new FullBrowserLogin({
    available: true,
    delegate: (session, action) => { assert.equal(session, id); assert.equal((action as { kind: string }).kind, 'decision')
      return { user: uid, expires: 42, mac: 'firmado' } },
    call: async (path, data) => {
      if (path === '/health') {
        if (!healthy) throw new Problem(503, 'No disponible.')
        return { ok: true }
      }
      assert.ok(path.startsWith('/operations/' + id + '/'))
      if (path.endsWith('/open')) assert.deepEqual(data, { uid, url })
      if (path.endsWith('/agent')) {
        assert.deepEqual(data, { kind: 'click', ref: 18, revision: 3 })
        current = { ...current, phase: 'approval', revision: 4, approval: { ...approval, risks: [] } }
      }
      if (path.endsWith('/control')) {
        assert.deepEqual(data, { action: { id: approval.id, kind: 'decision', revision: 4, choice: 'approve' },
          delegation: { user: uid, expires: 42, mac: 'firmado' } })
        current = { ...observation, id, url: url + 'login', jpeg: 'YWJj', revision: 5, tree: 'textbox Contraseña [ref=31]' }
      }
      return { ...current, jpeg: 'YWJj' }
    },
  }, async initial => { assert.equal(initial, observation.url); return url })
  assert.equal(await full.available(), false)
  healthy = true
  assert.equal(await full.available(), true)
  await assert.rejects(full.open(id, uid, observation.url), BrowserWaiting)
  const frame = await full.snapshot(id)
  assert.equal(frame?.loginOnly, true)
  assert.equal(frame?.approval?.id, approval.id)
  assert.equal('tree' in frame!, false)
  await assert.rejects(full.decide(id, { id: approval.id, kind: 'decision', revision: 3, choice: 'approve' }), { status: 409 })
  await full.decide(id, { id: approval.id, kind: 'decision', revision: 4, choice: 'approve' })
  await assert.rejects(full.open(id, uid, observation.url), BrowserLoginNeeded)
})
