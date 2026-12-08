import { expect, test } from '@playwright/test'
import { accessible, createMission, openMission, waitForState } from './helpers'

test('el contrato conserva el vencimiento de la tabla en el chat y el lienzo', async ({ page }) => {
  const id = '4'.repeat(64)
  const goal = 'Resume el contrato adjunto'
  const result = '## Contrato\n\n| Tema | Qué dice | Qué implica para ti | Página |\n| --- | --- | --- | --- |\n' +
    '| Vencimiento | Día 5 de cada mes | Paga como tarde el día 5 | 7 |\n\n- **Pago puntual:** antes del día 5.'
  await page.route('**/v1/missions/' + id, route => route.fulfill({ json: {
    id, goal, result, state: 'completed', steps: {}, plan: [], decisions: [], events: [],
    chat: [{ role: 'user', text: goal }, { role: 'assistant', text: result }],
  } }))
  await page.goto('/chat?m=' + id)
  await expect(page.getByText('Vencimiento: Día 5 de cada mes (pág. 7)').first()).toBeVisible()
  await page.getByRole('button', { name: 'Abrir informe', exact: true }).click()
  await expect(page.getByRole('cell', { name: 'Paga como tarde el día 5' })).toBeVisible()
  await expect(page.getByText('antes del día 5', { exact: false })).toHaveCount(0)
})

test('el lienzo ofrece gráficos, filtros, tabla ordenable, CSV e imágenes sin cargar el chat', async ({ page, request }) => {
  // CI no necesita Internet: prueba la decodificación con un PNG, no con HTML simulado.
  await page.route(/\/v1\/missions\/[^/]+\/media\?url=/, route => route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9r8AAAAASUVORK5CYII=', 'base64') }))
  const mission = await createMission(request, 'Prepara una comparación interactiva e2e con los datos proporcionados para la prueba')
  await waitForState(request, mission.id, 'completed')
  const article = await openMission(page, mission)
  await expect(article.getByRole('region', { name: 'Tabla de comparación, desplazable' })).toHaveCount(0)
  await article.getByText('Ver progreso', { exact: true }).click()
  await expect(article.getByText('He terminado de preparar el resultado.')).toBeVisible()
  await article.getByRole('button', { name: 'Abrir informe', exact: true }).click()
  const comparison = page.getByRole('region', { name: 'Comparación interactiva', exact: true })
  // Un section con nombre accesible expone role=region.
  await expect(comparison).toBeVisible()
  await expect(comparison.getByRole('button', { name: 'Copiar tabla' })).toBeVisible()
  await comparison.getByRole('button', { name: 'Gráfico', exact: true }).click()
  await expect(comparison.getByRole('figure', { name: 'Coste mensual', exact: true })).toBeVisible()
  await comparison.getByRole('button', { name: /Norte\s*19 €/ }).click()
  await expect(comparison.locator('dd').filter({ hasText: /^120$/ })).toBeVisible()
  await comparison.getByLabel('Comparar por', { exact: true }).selectOption({ label: 'Balance' })
  await expect(comparison.getByRole('button', { name: /Norte\s*-10/ })).toBeVisible()
  await comparison.getByLabel('Buscar en la comparación').fill('este')
  await expect(comparison.getByRole('button', { name: /Éste\s*0/ })).toBeVisible()
  await expect(comparison.getByRole('button', { name: /Sur\s*20/ })).toHaveCount(0)
  await comparison.getByLabel('Buscar en la comparación').fill('')
  await comparison.getByRole('button', { name: 'Tabla', exact: true }).click()
  await comparison.getByRole('button', { name: /Coste mensual/ }).click()
  await comparison.getByRole('button', { name: /Coste mensual/ }).click()
  await expect(comparison.locator('tbody tr').first()).toContainText('Sur')
  const download = page.waitForEvent('download')
  await comparison.getByRole('button', { name: 'Descargar CSV' }).click()
  expect((await download).suggestedFilename()).toBe('comparacion.csv')
  await expect(page.getByRole('img', { name: 'Referencia visual de Google' })).toBeVisible()
  await expect.poll(() => page.getByRole('img', { name: 'Referencia visual de Google' }).evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await expect(page.getByRole('link', { name: 'Fuente de la imagen' })).toHaveAttribute('href', 'https://www.google.com/')
  await expect(comparison.locator('..').locator('.rich-code')).toContainText('const total = 19 + 39 + 9')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await accessible(page)
})
