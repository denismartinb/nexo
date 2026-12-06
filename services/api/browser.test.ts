import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BrowserWaiting, operate, type BrowserView } from './browser.ts'

const observation: BrowserView = { id: 'test', revision: 1, phase: 'agent', expiresAt: 0,
  url: 'https://example.com/', title: 'Example', text: 'Example', jpeg: 'abc', fields: [], forms: [] }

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
    assert.equal((input as { observation: { trust: string } }).observation.trust, 'untrusted')
    return '{"kind":"prepare","index":0}'
  } }, 'test', observation.url, 'Rellenar y preparar un formulario'), BrowserWaiting)
})

test('el modelo no puede aprobar ni enviar', async () => {
  await assert.rejects(operate({
    open: async () => observation,
    action: async () => assert.fail('No debe llegar al worker'),
  }, { prompt: async () => '{"kind":"decision","choice":"approve"}' }, 'test', observation.url, 'Aprobar'))
})
