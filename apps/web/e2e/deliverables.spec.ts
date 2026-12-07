import { test, expect } from '@playwright/test'
import { createMission, openMission, waitForState } from './helpers'

test('abre un deck Legacy y navega con controles, teclado y miniaturas', async ({ page, request }, info) => {
  const mission = await createMission(request, 'Resultados trimestrales')
  await waitForState(request, mission.id, 'completed')
  const path = '/v1/missions/' + mission.id
  const detail = await (await request.get(path)).json()
  const sha = 'a'.repeat(64)
  const deck = { title: 'Balance del trimestre', slides: [
    { title: 'Resultados', bullets: ['Ingresos de 36.000 €'], notes: 'Destacar el total.',
      table: { columns: ['Concepto', 'Importe'], rows: [['Ingresos', '36.000 €']] } },
    { title: 'Próximos pasos', bullets: ['Revisar el margen'], notes: 'Cerrar con los plazos.' },
  ], pdf: path + '/presentation/pdf/' + sha, pptx: path + '/presentation/pptx/' + sha }
  await page.route('**' + path, route => route.fulfill({ json: { ...detail, deck } }))
  const article = await openMission(page, mission)
  await article.getByRole('button', { name: 'Abrir presentación', exact: true }).click()
  const stage = page.getByRole('region', { name: 'Visor de diapositivas' })
  await expect(stage.getByRole('heading', { name: 'Resultados' })).toBeVisible()
  await expect(stage.getByRole('table')).toContainText('36.000 €')
  await expect(page.getByRole('link', { name: 'PowerPoint', exact: true })).toHaveAttribute('href', deck.pptx)
  await expect(page.getByRole('link', { name: 'PDF', exact: true })).toHaveAttribute('href', deck.pdf)
  await page.screenshot({ path: info.outputPath('deck.png') })
  if (process.env.NEXO_DECK_CAPTURE_DIR) await page.screenshot({ path: process.env.NEXO_DECK_CAPTURE_DIR + '/next-deck-' + info.project.name + '.png' })
  await stage.getByRole('button', { name: 'Siguiente' }).click()
  await expect(stage.getByRole('heading', { name: 'Próximos pasos' })).toBeVisible()
  await expect(stage.getByRole('heading', { name: 'Resultados' })).toHaveCount(0)
  await stage.press('ArrowLeft')
  await expect(stage.getByRole('heading', { name: 'Resultados' })).toBeVisible()
  await page.getByRole('navigation', { name: 'Miniaturas' }).getByRole('button', { name: /Próximos pasos/ }).click()
  await expect(stage.getByRole('heading', { name: 'Próximos pasos' })).toBeVisible()
  const fullscreen = stage.getByRole('button', { name: 'Pantalla completa' })
  if (await fullscreen.count()) {
    await fullscreen.click()
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true)
  }
})

test('muestra el vídeo persistido aunque el informe de la misión tenga una tabla', async ({ page, request }) => {
  const mission = await createMission(request, 'Vídeo del viaje')
  await waitForState(request, mission.id, 'completed')
  const path = '/v1/missions/' + mission.id
  const detail = await (await request.get(path)).json()
  const sha256 = 'a'.repeat(64)
  const result = '## Imágenes del viaje\n| Foto | Lugar |\n| --- | --- |\n| Una | Costa |'
  await page.route('**' + path, route => route.fulfill({ json: { ...detail, video: { sha256 }, result,
    chat: [{ role: 'user', text: mission.goal }, { role: 'assistant', text: result }] } }))
  const article = await openMission(page, mission)
  await expect(article.locator('video')).toHaveAttribute('src', path + '/videos/' + sha256)
  await expect(article.getByRole('link', { name: 'Descargar vídeo' })).toHaveAttribute('download', 'video-nexo.mp4')
  await expect(article.getByRole('button', { name: 'Abrir informe' })).toHaveCount(0)
})

test('abre un documento compartido sin sesión en un iframe aislado', async ({ page }) => {
  const token = 'a'.repeat(43)
  await page.route('**/v1/shared/artifacts', async route => {
    expect(route.request().headers().authorization).toBe('Bearer ' + token)
    await route.fulfill({ json: { kind: 'document', title: 'Informe de prueba', version: 2,
      html: `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'"><h2>Informe mensual</h2><script>document.body.textContent = 'No debe ejecutarse'</script>` } })
  })
  await page.goto('/entregables/compartidos#' + token)
  await expect(page.getByText('Solo lectura · Versión 2')).toBeVisible()
  const frame = page.getByTitle('Informe de prueba')
  await expect(frame).toHaveAttribute('sandbox', '')
  await expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer')
  await expect(frame.contentFrame().getByRole('heading', { name: 'Informe mensual' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Compartir' })).toHaveCount(0)
})

test('un gráfico compartido muestra el gráfico y sus datos sin scripts dentro del iframe', async ({ page }) => {
  await page.route('**/v1/shared/artifacts', route => route.fulfill({ json: { kind: 'chart', title: 'Precipitación', version: 1,
    chart: { type: 'bar', label: 'Milímetros', points: [{ category: 'Enero', value: 20 }, { category: 'Febrero', value: 35 }] } } }))
  await page.goto('/entregables/compartidos#' + 'b'.repeat(43))
  const frame = page.getByTitle('Precipitación')
  await expect(frame).toHaveAttribute('sandbox', '')
  await expect(frame.contentFrame().getByRole('table')).toContainText('Febrero')
  await expect(frame.contentFrame().locator('svg')).toBeVisible()
})
