// P20 · GitHub de solo lectura en Ajustes › Conexiones.
import { expect, test } from '@playwright/test'
import { accessible } from './helpers'
import { openSettings } from './v21-helpers'

test('P20: sin la app configurada ni accesos no se enseña GitHub', async ({ page }) => {
  await openSettings(page)
  await expect(page.getByLabel('Herramientas conectadas')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'GitHub', exact: true })).toHaveCount(0)
})

test('P20: cuentas con acceso, dar acceso y quitarlo', async ({ page }) => {
  let installations = [{ installationId: 77, account: 'denis', usedAt: Date.UTC(2026, 11, 8), createdAt: 0, expireAt: 0 }]
  const removed: string[] = []
  await page.route('**/v1/github', route => route.fulfill({ json: { configured: true, installations } }))
  await page.route('**/v1/github/77', route => { removed.push(route.request().method()); installations = []; return route.fulfill({ status: 204 }) })
  await openSettings(page)
  const github = page.getByRole('region', { name: 'GitHub' })
  await expect(github).toContainText('Solo lectura')
  await expect(github).toContainText('denis')
  await expect(github.getByRole('link', { name: 'Dar acceso a otros repos' })).toHaveAttribute('href', '/v1/github/install')
  await accessible(page)
  await github.getByRole('button', { name: 'Quitar acceso a denis' }).click()
  await expect(github).toContainText('Los repos públicos se leen sin conectar nada.')
  await expect(github.getByRole('link', { name: 'Dar acceso a repos privados' })).toBeVisible()
  expect(removed).toEqual(['DELETE'])
})
