import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { chromium } from 'playwright'
import { checkProjectActions, previewInput, projectMobileOverflow } from './project-preview.mjs'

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

test('Playwright detecta un desbordamiento de 40 px a 320 px aunque a 393 px no desborde', async () => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 393, height: 640 } })
    await page.setContent('<style>body{margin:0}main{min-width:360px}</style><main>843,21 € · 954,83 €</main>')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 393)
    assert.equal(await projectMobileOverflow(page), 40)
    assert.equal(page.viewportSize().width, 393)
    await page.addStyleTag({ content: 'main{min-width:0}' })
    assert.equal(await projectMobileOverflow(page), 0)
  } finally {
    await browser.close()
  }
})

test('Playwright exige que la corrección aparezca después de responder, no como solución estática', async () => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    const actions = [{ kind: 'text', name: 'Repaso' }, { kind: 'button', name: 'Obrigado' },
      { kind: 'button', name: 'Corregir' }, { kind: 'new-text', name: '1 de 1' }]
    const exercise = '<h1>Repaso</h1><button type="button" onclick="window.correct=true">Obrigado</button>' +
      '<button type="button" onclick="if(window.correct)document.querySelector(\'output\').textContent=\'1 de 1\'">Corregir</button>'
    await page.setContent(exercise + '<output>1 de 1</output>')
    assert.equal(await checkProjectActions(page, actions), 3)
    await page.setContent(exercise + '<output></output>')
    assert.equal(await checkProjectActions(page, actions), 4)
    assert.equal(await page.locator('output').textContent(), '1 de 1')
  } finally {
    await browser.close()
  }
})
