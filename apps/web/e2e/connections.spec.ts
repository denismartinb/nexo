import { expandSettings, openSettings } from './v21-helpers'
import { test, expect } from '@playwright/test'
import { accessible } from './helpers'

test('pantalla Conexiones: muestra Gmail, Calendar, Drive y Slack, conecta y desconecta', async ({ page, request }) => {
  await request.delete('/v1/connections/gmail')
  await page.route('**/v1/connections', async route => {
    const response = await route.fetch()
    const data = await response.json()
    for (const connection of data.connections) connection.grantedScopes = [
      { scope: 'https://www.googleapis.com/auth/calendar.readonly', label: 'https://www.googleapis.com/auth/calendar.readonly' },
    ]
    await route.fulfill({ response, json: data })
  })
  await openSettings(page)
  const panel = page.getByLabel('Herramientas conectadas')
  await expect(panel).toBeVisible()

  for (const name of ['Gmail', 'Google Calendar', 'Google Drive', 'Slack']) {
    await expect(panel.getByRole('heading', { name, exact: true })).toBeVisible()
  }

  const gmailCard = panel.locator('[data-connector="gmail"]')
  await expect(gmailCard).toContainText('Sin conectar')
  await gmailCard.getByRole('button', { name: 'Conectar con Google', exact: true }).click()
  await expect(page).toHaveURL(/conexion=gmail&estado=conectado/)
  await expandSettings(page)

  await expect(panel.getByRole('status')).toContainText('Conexión actualizada correctamente.')
  await expect(gmailCard).toContainText('Conectado')
  await expect(gmailCard).not.toContainText('Permisos concedidos')
  await expect(page.getByLabel('Herramientas conectadas')).not.toContainText(/https?:\/\/|googleapis\.com|scope/i)
  await expect(gmailCard.getByRole('button', { name: 'Desconectar' })).toBeVisible()

  await accessible(page)

  await gmailCard.getByRole('button', { name: 'Desconectar' }).click()
  await expect(gmailCard).toContainText('Sin conectar')
  await expect(gmailCard.getByRole('button', { name: 'Conectar con Google', exact: true })).toBeVisible()
})
