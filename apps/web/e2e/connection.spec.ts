import { test, expect } from '@playwright/test'

test('una ruta antigua no redirige al chat', async ({ page }) => {
  await page.goto('/mision/' + 'a'.repeat(64))
  await expect(page.getByLabel('Pide lo que quieras', { exact: true })).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/mision/' + 'a'.repeat(64))
})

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
  await expect(page.getByLabel('Pide lo que quieras', { exact: true })).toBeVisible()
})
