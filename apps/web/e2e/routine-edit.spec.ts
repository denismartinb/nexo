import { expect, test } from '@playwright/test'
import { themeProfile } from './theme-helpers'

// Contrato de layout y foco; no sustituye la prueba con teclado software de Safari iOS.
for (const theme of ['light', 'dark'] as const) test(`mantiene título y campo visibles en la cadena Hora→Minutos (${theme})`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await themeProfile(page, theme)
  const rule = { id: 'daily', title: 'Novedades del equipo', instruction: 'Resume las novedades del equipo.',
    active: true, nextAt: null, timezone: 'Europe/Madrid', trigger: { kind: 'cron', expression: '35 14 * * *' },
    action: { kind: 'mission', goal: 'Resume las novedades del equipo.' } }
  await page.route('**/v1/automations', route => route.fulfill({ json: [rule] }))
  await page.route('**/v1/routines', route => route.fulfill({ json: [rule] }))
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
  const editor = page.getByRole('dialog', { name: 'Editar rutina' })
  const open = () => page.getByRole('button', { name: rule.title, exact: true }).click()
  const minute = editor.getByRole('textbox', { name: 'Minutos', exact: true })
  const visibleInside = async (selector: string) => editor.evaluate((panel, selector) => {
    const rect = panel.querySelector(selector)!.getBoundingClientRect()
    const bounds = panel.getBoundingClientRect()
    const viewport = window.visualViewport!
    return rect.top >= Math.max(bounds.top, viewport.offsetTop) &&
      rect.bottom <= Math.min(bounds.bottom, viewport.offsetTop + viewport.height)
  }, selector)
  await open()
  await expect.poll(() => visibleInside('h2')).toBe(true)
  for (let attempt = 0; attempt < 2; attempt++) {
    for (const label of ['Hora', 'Minutos', 'Nombre de la rutina', 'Zona horaria']) {
      const field = editor.getByRole('textbox', { name: label, exact: true })
      await field.focus()
      const pageScroll = await page.evaluate(() => window.scrollY)
      await page.setViewportSize({ width: 390, height: 400 })
      await expect(field).toBeFocused()
      await expect.poll(() => visibleInside('h2')).toBe(true)
      await expect.poll(() => visibleInside('footer')).toBe(true)
      await expect.poll(() => field.evaluate(input => {
        const panel = input.closest('dialog')!
        const rect = input.getBoundingClientRect()
        return rect.top >= panel.querySelector('header')!.getBoundingClientRect().bottom &&
          rect.bottom <= panel.querySelector('footer')!.getBoundingClientRect().top
      })).toBe(true)
      await expect(minute).toHaveValue('35')
      expect(await page.evaluate(() => window.scrollY)).toBe(pageScroll)
      await field.evaluate(input => input.blur())
      await page.setViewportSize({ width: 390, height: 844 })
      await expect.poll(() => visibleInside('h2')).toBe(true)
    }
  }
  await editor.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await open()
  await expect.poll(() => visibleInside('h2')).toBe(true)
  await expect(minute).toHaveValue('35')
})

test('edita intervalos a mano o con lenguaje natural sin crear otra rutina', async ({ page }) => {
  let rule = { id: 'btc', title: 'Precio del Bitcoin', instruction: 'Consulta Bitcoin en USD y EUR',
    active: false, nextAt: null, timezone: 'Europe/Madrid', trigger: { kind: 'interval', everyMinutes: 5 },
    action: { kind: 'mission', goal: 'Consulta Bitcoin en USD y EUR' } }
  let writes = 0
  await page.route('**/v1/automations', route => route.fulfill({ json: [rule] }))
  await page.route('**/v1/routines', route => {
    expect(route.request().method()).toBe('GET')
    return route.fulfill({ json: [rule] })
  })
  await page.route('**/v1/routines/btc/preview', route => {
    expect(route.request().postDataJSON()).toEqual({ text: 'Cambia sólo la frecuencia a cada 10 minutos' })
    return route.fulfill({ json: { title: rule.title, instruction: rule.instruction, timezone: rule.timezone,
      trigger: { kind: 'interval', everyMinutes: 10 } } })
  })
  await page.route('**/v1/routines/btc', route => {
    expect(route.request().method()).toBe('PATCH')
    expect(route.request().postDataJSON()).toEqual({ title: rule.title, instruction: rule.instruction,
      timezone: rule.timezone, grants: [], trigger: { kind: 'interval', everyMinutes: writes ? 15 : 10 } })
    rule = { ...rule, ...route.request().postDataJSON() }; writes++
    return route.fulfill({ json: rule })
  })
  await page.goto('/')
  await page.getByRole('button', { name: rule.title, exact: true }).focus()
  await page.keyboard.press('Enter')
  const editor = page.getByRole('dialog', { name: 'Editar rutina' })
  await expect(editor).toBeVisible()
  await expect(editor.getByLabel('Cada cuántos minutos')).toHaveValue('5')
  await expect(editor.getByLabel('Qué hacer', { exact: true })).toHaveValue(rule.instruction)
  await page.getByText('Editar con lenguaje natural', { exact: true }).click()
  await editor.getByLabel('Qué quieres cambiar').fill('Cambia sólo la frecuencia a cada 10 minutos')
  await editor.getByRole('button', { name: 'Preparar cambios' }).click()
  await expect(editor.getByLabel('Cada cuántos minutos')).toHaveValue('10')
  expect(writes).toBe(0)
  await editor.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(editor).toHaveCount(0)
  await page.getByRole('button', { name: 'Opciones de ' + rule.title, exact: true }).click()
  await page.getByRole('button', { name: 'Editar rutina', exact: true }).click()
  await expect(editor.getByLabel('Cada cuántos minutos')).toHaveValue('10')
  await editor.getByLabel('Cada cuántos minutos').fill('15')
  await editor.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(editor).toHaveCount(0)
  expect(writes).toBe(2)
  await page.getByRole('button', { name: rule.title, exact: true }).click()
  await editor.getByRole('button', { name: 'Ver historial' }).click()
  await expect(page.getByRole('region', { name: 'Historial de la rutina' })).toBeVisible()
  await page.getByRole('button', { name: 'Editar rutina', exact: true }).click()
  await expect(editor.getByLabel('Cada cuántos minutos')).toHaveValue('15')
  await page.keyboard.press('Escape')
  await expect(editor).toHaveCount(0)
})
