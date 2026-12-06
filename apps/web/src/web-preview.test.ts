import assert from 'node:assert/strict'
import { test } from 'node:test'
import { extractHtmlDocument, removeHtmlDocumentFence, sandboxedDocument } from './web-preview.ts'

test('extrae HTML cercado de una respuesta y conserva el texto restante', () => {
  const source = 'Vista inicial\n```html\n<!doctype html><html><body>Hola</body></html>\n```\nFin'
  assert.equal(extractHtmlDocument(source), '<!doctype html><html><body>Hola</body></html>')
  assert.equal(removeHtmlDocumentFence(source), 'Vista inicial\n\nFin')
})

test('no trata otros bloques como HTML y añade una política aislada al srcdoc', () => {
  assert.equal(extractHtmlDocument('```js\nalert(1)\n```'), undefined)
  assert.match(sandboxedDocument('<html><body>Hola</body></html>'), /Content-Security-Policy/)
})

test('sustituye una política previa del documento por la política aislada del preview', () => {
  const source = '<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'"></head><body>Hola</body></html>'
  const isolated = sandboxedDocument(source)
  assert.equal(isolated.match(/http-equiv="Content-Security-Policy"/g)?.length, 1)
  assert.match(isolated, /script-src 'unsafe-inline'/)
})
