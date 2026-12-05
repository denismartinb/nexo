import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { previewInput } from './project-preview.mjs'

const js = 'document.body.textContent = "Vista";'
const html = '<!doctype html><html><body><script>' + js + '</script></body></html>'
const checks = [{ kind: 'text', name: 'Vista' }]

test('la vista usa origen opaco y solo autoriza el script exacto de la compilación', () => {
  const { csp } = previewInput({ html, checks })
  const sha = createHash('sha256').update(js).digest('base64')
  assert.ok(csp.includes("script-src 'sha256-" + sha + "'"))
  for (const rule of ["sandbox allow-scripts", "default-src 'none'", "form-action 'none'"]) assert.ok(csp.includes(rule))
  assert.ok(!csp.includes('allow-same-origin'))
  assert.throws(() => previewInput({ html: html.replace('<body>', '<body><script></script>'), checks }))
  assert.throws(() => previewInput({ html, checks: [{ kind: 'fill', name: 'Correo' }, ...checks] }))
})
