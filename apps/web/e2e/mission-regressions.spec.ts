import { test, expect } from './f1-fixture'
import { openMission } from './helpers'

test('una aprobación permanece en el hilo durante quince segundos', async ({ page, api }) => {
  const mission = api.seed('Aprueba el informe de biblioteca', 'waiting_user')
  const article = await openMission(page, mission)
  await expect(article.getByRole('button', { name: 'Aprobar', exact: true })).toBeVisible()
  await page.evaluate(id => {
    const target = document.getElementById('mission-' + id)!
    const monitor = { missing: false }; Object.assign(window, { attentionMonitor: monitor })
    new MutationObserver(() => { if (!target.textContent?.includes('Aprobar')) monitor.missing = true })
      .observe(target, { childList: true, subtree: true, characterData: true })
  }, mission.id)
  await expect.poll(() => api.connected).toBe(1)
  api.emit(mission, { type: 'status.changed', phrase: 'Tu aprobación sigue pendiente' })
  await page.waitForTimeout(15_000)
  expect(await page.evaluate(() => (window as unknown as { attentionMonitor: { missing: boolean } }).attentionMonitor.missing)).toBe(false)
  await article.getByRole('button', { name: 'Todavía no', exact: true }).click()
  await expect(article.getByRole('button', { name: 'Aprobar', exact: true })).toHaveCount(0)
})

test('no inventa progreso al planificar y cuenta solo pasos terminados', async ({ page, api }) => {
  const initial = api.seed('Aprueba el plan de lectura', 'running')
  expect(initial.events.some(event => event.type === 'plan.updated')).toBe(false)
  const article = await openMission(page, initial)
  await expect(article).toContainText('Entendiendo lo que necesitas')
  await expect(article.getByRole('progressbar')).toHaveCount(0)
  await expect(article.getByText('Pasos terminados:', { exact: false })).toHaveCount(0)
  await expect(article).not.toContainText('100%')
  await expect.poll(() => api.connected).toBe(1)
  api.ask(initial)
  await article.getByText('Ver progreso', { exact: true }).click()
  await expect(article.getByText('Pasos terminados: 1 de 2', { exact: true })).toBeVisible()
  expect(await article.getByRole('progressbar').evaluateAll(elements => elements.filter(element => (element as HTMLProgressElement).value === 1).length)).toBe(1)
  await article.getByRole('button', { name: 'Aprobar', exact: true }).click()
  await expect(article.getByText('Pasos terminados: 2 de 2', { exact: true })).toBeVisible()
  await expect(article.getByRole('progressbar')).toHaveCount(2)
  await expect.poll(() => article.getByRole('progressbar').evaluateAll(elements =>
    elements.filter(element => (element as HTMLProgressElement).value === 1).length)).toBe(2)
})

test('el compositor crece sin tapar la entrega y el documento se descarga desde la hoja', async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const mission = api.seed('Prepara una guía de lectura')
  const article = await openMission(page, mission)
  const form = page.getByRole('form', { name: 'Responder a Nexo', exact: true })
  const download = article.getByRole('button', { name: 'Abrir documento', exact: true })
  await form.locator('textarea').fill('Una pregunta\n'.repeat(7))
  await download.scrollIntoViewIfNeeded()
  await download.click({ trial: true })
  const bounds = await download.boundingBox(), composer = await form.boundingBox()
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(composer!.y)
  await download.click()
  await expect(page).toHaveURL(/lienzo=document/)
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Descargar documento', exact: true }).click()])
  expect(file.suggestedFilename()).toBe('nexo-' + mission.id.slice(0, 8) + '.md')
  await page.getByRole('button', { name: 'Cerrar lienzo', exact: true }).click()
  await expect(download).toBeFocused()
})
