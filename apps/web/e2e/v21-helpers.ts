import { expect, type Page } from '@playwright/test'
export async function expandSettings(page: Page) {
  await expect(page.getByRole('heading', { name: 'Perfil', exact: true })).toBeVisible()
  await expect(page.getByText('Modelo y proveedor', { exact: true })).toBeAttached()
  for (const summary of await page.locator('details > summary').all()) {
    if (!await summary.evaluate(element => (element.parentElement as HTMLDetailsElement).open)) await summary.click()
  }
}
export async function openSettings(page: Page) {
  await page.goto('/chat?ajustes=1')
  await expandSettings(page)
}
export async function assertHomeLayout(page: Page, mobile: boolean) {
  const hero = page.getByRole('region', { name: 'Nexo, todo en marcha', exact: true })
  const composer = page.getByRole('form', { name: 'Nuevo encargo', exact: true })
  await expect(hero).toHaveCSS('border-radius', '30px')
  const box = (await hero.boundingBox())!, form = (await composer.boundingBox())!
  expect([box.x, box.y, box.width, box.height]).toEqual([10, 10, mobile ? 370 : 1420, mobile ? 252 : 280])
  expect(form.width).toBe(mobile ? 354 : 680)
  expect(form.y).toBeGreaterThan(box.y + box.height - 40)
  expect(form.y).toBeLessThan(box.y + box.height + 10)
  expect(Math.abs(form.x + form.width / 2 - (box.x + box.width / 2))).toBeLessThan(1)
  const navigation = page.getByRole('navigation', { name: 'Navegación principal' })
  await expect(navigation).toHaveCSS('position', 'absolute')
  await expect(navigation.getByRole('button', { name: /^Misiones(?:\s*\d+)?$/ })).toBeVisible()
  const nav = (await navigation.boundingBox())!
  expect(nav.y).toBeGreaterThan(form.y + form.height)
  expect(nav.y + nav.height).toBeLessThanOrEqual(mobile ? 844 : 900)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}
