import { expect, test } from '@playwright/test'

test('Temas muestra la última medición y tendencia, y desaparece si no hay monitores', async ({ page }) => {
  let rules = [{
    id: 'ventas', title: 'Ventas', active: true, nextAt: null,
    trigger: { kind: 'monitor', format: 'json' },
    action: { kind: 'notice', text: 'Cambio en las ventas.' },
    observations: [{ at: 1800000000000, value: 12 }, { at: 1800000060000, value: 14 }],
  }]
  await page.route('**/v1/automations', route => route.fulfill({ json: rules }))
  await page.goto('/')
  await expect(page.getByText('Último dato: 14').filter({ visible: true })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Tendencia de las últimas observaciones' })).toBeVisible()
  await expect(page.getByText('Sube respecto a la observación anterior.').filter({ visible: true })).toBeVisible()
  rules = []
  await page.reload()
  await expect(page.getByRole('region', { name: 'Tu día' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Tus temas' })).toHaveCount(0)
  await expect(page.getByText('Último dato: 14')).toHaveCount(0)
})
