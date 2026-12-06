import { test, expect } from '@playwright/test'

test('un fallo de conexión nunca activa la demo y permite reintentar', async ({ page }) => {
  let unavailable = true
  await page.route('**/v1/health', route => unavailable
    ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Sin conexión"}' })
    : route.continue())
  await page.goto('http://127.0.0.1:8080/?demo')
  await expect(page.getByRole('heading', { name: 'No podemos conectar con Nexo' })).toBeVisible()
  await expect(page.getByText('Conexiones simuladas.')).toHaveCount(0)
  await expect(page.getByLabel('¿Qué quieres conseguir?', { exact: true })).toHaveCount(0)
  unavailable = false
  await page.getByRole('button', { name: 'Reintentar conexión' }).click()
  await expect(page.getByLabel('¿Qué quieres conseguir?', { exact: true })).toBeVisible()
})
