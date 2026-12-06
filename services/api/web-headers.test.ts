import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { responseHeaders, webHeaders } from './web-headers.ts'

test('la web solo ejecuta los scripts empotrados en el HTML de distribución', () => {
  const source = 'const marca = "Nexo";\n'
  const policy = webHeaders('<script type="module">' + source + '</script>')['Content-Security-Policy']
  assert.match(policy, /default-src 'none';/)
  assert.ok(policy.includes("script-src 'sha256-" + createHash('sha256').update(source).digest('base64') + "';"))
  assert.match(policy, /frame-src 'self'; frame-ancestors 'none';/)
  assert.equal(responseHeaders['X-Content-Type-Options'], 'nosniff')
  assert.match(webHeaders('<main>Sin script</main>')['Content-Security-Policy'], /script-src 'none';/)
})
