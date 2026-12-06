import { test, expect } from '@playwright/test'
import { createMission, openMission, waitForState } from './helpers'

test('una aprobación permanece en el hilo durante quince segundos', async ({ page, request }) => {
  const mission = await createMission(request, 'Aprueba el informe de biblioteca ' + crypto.randomUUID().slice(0, 8))
  await waitForState(request, mission.id, 'waiting')
  const article = await openMission(page, mission)
  await expect(article.getByRole('button', { name: 'Aprobar', exact: true })).toBeVisible()
  await page.evaluate(id => {
    const target = document.getElementById('mission-' + id)!
    const monitor = { missing: false }; Object.assign(window, { attentionMonitor: monitor })
    new MutationObserver(() => { if (!target.textContent?.includes('Aprobar')) monitor.missing = true })
      .observe(target, { childList: true, subtree: true, characterData: true })
  }, mission.id)
  await page.waitForTimeout(15_000)
  expect(await page.evaluate(() => (window as unknown as { attentionMonitor: { missing: boolean } }).attentionMonitor.missing)).toBe(false)
  await article.getByRole('button', { name: 'Todavía no', exact: true }).click()
  await expect(article.getByRole('button', { name: 'Aprobar', exact: true })).toHaveCount(0)
})

test('no inventa progreso al planificar y cuenta solo pasos terminados', async ({ page, request }) => {
  const initial = await createMission(request, 'Aprueba el plan de lectura ' + crypto.randomUUID().slice(0, 8))
  expect(initial.plan).toHaveLength(0)
  let planning = true
  await page.route('**/v1/missions/' + initial.id, async route => {
    if (planning) await route.fulfill({ json: initial })
    else await route.continue()
  })
  await page.route('**/v1/timeline*', async route => {
    const response = await route.fetch(), data = await response.json()
    if (planning) data.missions = data.missions.map((mission: { id: string }) => mission.id === initial.id ? initial : mission)
    await route.fulfill({ response, json: data })
  })
  await page.route('**/v1/day', async route => {
    const response = await route.fetch(), data = await response.json()
    if (planning) data.missions = data.missions.map((mission: { id: string }) => mission.id === initial.id ? initial : mission)
    await route.fulfill({ response, json: data })
  })
  const article = await openMission(page, initial)
  await expect(article).toContainText('Entendiendo lo que necesitas')
  await expect(article.getByRole('progressbar')).toHaveCount(0)
  await expect(article).not.toContainText('100%')
  await waitForState(request, initial.id, 'waiting')
  planning = false
  await article.getByText('Ver progreso', { exact: true }).click()
  await expect(article).toContainText('50%')
  expect(await article.getByRole('progressbar').evaluateAll(elements => elements.filter(element => (element as HTMLProgressElement).value === 1).length)).toBe(1)
  const detail = await (await request.get('/v1/missions/' + initial.id)).json()
  const decision = detail.decisions.find((value: { choice?: string }) => !value.choice)
  await request.post('/v1/decisions/' + decision.id + '/resolve', { data: { version: decision.version, choice: 'approve' } })
  await expect(article).toContainText('100%')
})

test('el compositor crece sin tapar la entrega y el documento se descarga desde la hoja', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const mission = await createMission(request, 'Prepara una guía de lectura ' + crypto.randomUUID().slice(0, 8))
  await waitForState(request, mission.id, 'completed')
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
  await expect(form.locator('textarea')).toHaveValue('Una pregunta\n'.repeat(7))
})
