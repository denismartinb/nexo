import { expect, test } from '@playwright/test'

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
      timezone: rule.timezone, trigger: { kind: 'interval', everyMinutes: writes ? 15 : 10 } })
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
