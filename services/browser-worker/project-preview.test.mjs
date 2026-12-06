import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { previewInput, runChecks } from './project-preview.mjs'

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

test('devuelve evidencia de cada comprobación aunque una falle', async () => {
  const seen = []
  const page = {
    url: () => 'https://project.nexo.invalid/',
    getByRole: (role, options) => {
      seen.push([role, options])
      return { filter: () => ({ first: () => ({ waitFor: async () => {} }) }) }
    },
    getByText: (text, options) => {
      seen.push([text, options])
      return { filter: () => ({ first: () => ({ waitFor: async () => { throw Error() } }) }), count: async () => 0 }
    },
    evaluate: async () => 'h1: Cafetería',
  }
  const list = [{ kind: 'text', name: 'Inexistente' }, { kind: 'role', role: 'heading', name: 'Cafetería' }]
  assert.doesNotThrow(() => previewInput({ html, checks: list }))
  const result = await runChecks(page, list, ['warn: consola'], async () => '/9j/')
  assert.deepEqual(seen, [['Inexistente', { exact: true }], ['heading', { name: 'Cafetería', exact: true }]])
  assert.deepEqual(result[0], { action: 'visible', expected: list[0], ok: false, observed: 'Sin coincidencias.',
    dom: 'h1: Cafetería', console: ['warn: consola'], jpeg: '/9j/' })
  assert.equal(result[1].ok, true)
})
