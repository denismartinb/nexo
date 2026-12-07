import assert from 'node:assert/strict'
import { BrowserSessions } from './browser.mjs'
import { fetchPage } from './network.mjs'

const writes = new Set(['https://httpbin.org/post'])
const browser = new BrowserSessions({
  hosts: new Set(['example.com', 'httpbin.org']), writes, sandbox: !process.argv.includes('--local-no-sandbox'),
  fetcher: (url, options) => {
    assert.notEqual(options.method, 'POST', 'El smoke nunca envía formularios.')
    return fetchPage(url, options)
  },
})
try {
  const page = await browser.create('smoke-read', 'https://example.com/')
  assert.match(page.title, /Example Domain/)
  assert.ok(page.jpeg)
  console.log('Chromium leyó example.com y generó una captura.')
  let form = await browser.create('smoke-form', 'https://httpbin.org/forms/post')
  const field = form.fields.find(item => /customer name/i.test(item.label))
  assert.ok(field)
  form = await browser.action('smoke-form', 'agent', { kind: 'fill', index: field.index, value: 'Nexo Smoke', revision: form.revision })
  form = await browser.action('smoke-form', 'agent', { kind: 'prepare', index: 0, revision: form.revision })
  assert.equal(form.phase, 'approval')
  assert.ok(form.approval.fields.includes('custname'))
  console.log('Chromium rellenó httpbin.org/forms/post y se detuvo en aprobación sin enviar.')
} finally { await Promise.all(['smoke-read', 'smoke-form'].map(id => browser.close(id))) }
