import { test, expect } from '@playwright/test'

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
