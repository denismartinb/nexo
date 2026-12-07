import { test, expect } from './f1-fixture'

for (const narrow of [false, true]) {
  test(`Inicio sin rótulo y aviso compacto alineado al contenido${narrow ? ' a 320 px' : ''}`, async ({ page, api }) => {
    if (narrow) await page.setViewportSize({ width: 320, height: 844 })
    api.seed('Revisa el resumen antes de continuar', 'waiting_user')
    await page.addInitScript(() => {
      Object.defineProperty(Notification, 'permission', { get: () => 'default' })
    })
    await page.route('**/v1/notifications', route => route.fulfill({ json: {
      preferences: { attention: true, completed: false, failed: false, budget: false }, publicKey: 'AQID',
    } }))
    await page.goto('/')
    const hero = page.getByRole('region', { name: 'Nexo, todo en marcha', exact: true })
    await expect(hero.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(hero).not.toContainText('HAZLO')
    const prompt = page.getByRole('complementary', { name: 'Avisos de misión' })
    await expect(prompt).toBeVisible()
    const box = (await prompt.boundingBox())!
    const content = await page.getByRole('region', { name: 'Tu día', exact: true }).evaluate(node => {
      const rect = node.getBoundingClientRect(), style = getComputedStyle(node)
      return { x: rect.x + parseFloat(style.paddingLeft), width: rect.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) }
    })
    expect(Math.abs(box.x - content.x)).toBeLessThan(1)
    expect(Math.abs(box.width - content.width)).toBeLessThan(1)
    expect(box.height).toBeLessThan(narrow ? 240 : 200)
    const activate = (await prompt.getByRole('button', { name: 'Activar avisos', exact: true }).boundingBox())!
    const dismiss = prompt.getByRole('button', { name: 'Ahora no', exact: true })
    const dismissBox = (await dismiss.boundingBox())!
    expect(Math.abs(activate.y - dismissBox.y)).toBeLessThan(1)
    expect(activate.width + dismissBox.width).toBeLessThan(box.width)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await dismiss.click()
    await expect(prompt).toHaveCount(0)
    await page.reload()
    await expect(hero.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(prompt).toHaveCount(0)
  })
}
