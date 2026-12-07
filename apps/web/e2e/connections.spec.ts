import { test, expect } from '@playwright/test'
import { accessible } from './helpers'

test('pantalla Conexiones: muestra Gmail, Calendar, Drive y Slack, conecta y desconecta', async ({ page, request }) => {
  await request.delete('/v1/connections/gmail')
  await page.goto('/chat?ajustes=1')
  const panel = page.getByLabel('Herramientas conectadas')
  await expect(panel).toBeVisible()

  for (const name of ['Gmail', 'Google Calendar', 'Google Drive', 'Slack']) {
    await expect(panel.getByRole('heading', { name, exact: true })).toBeVisible()
  }

  const gmailCard = panel.locator('[data-connector="gmail"]')
  await expect(gmailCard).toContainText('Sin conectar')
  await gmailCard.getByRole('button', { name: 'Conectar con Google', exact: true }).click()

  await expect(panel.getByRole('status')).toContainText('Conexión actualizada correctamente.')
  await expect(gmailCard).toContainText('Conectado')
  await expect(gmailCard).toContainText('Permisos concedidos')
  await expect(gmailCard.getByRole('button', { name: 'Desconectar' })).toBeVisible()

  await accessible(page)

  await gmailCard.getByRole('button', { name: 'Desconectar' }).click()
  await expect(gmailCard).toContainText('Sin conectar')
  await expect(gmailCard.getByRole('button', { name: 'Conectar con Google', exact: true })).toBeVisible()
})
