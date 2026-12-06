import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test, expect } from '@playwright/test'

test('regenera capturas de la aplicación conectada @screenshots', async ({ page, request }, info) => {
  test.skip(process.env.NEXO_SCREENSHOTS !== '1', 'Solo el comando screenshots regenera las capturas.')
  const folder = resolve('../../screenshots')
  await mkdir(folder, { recursive: true })
  const capture = async (name: string) => {
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: resolve(folder, name + '-' + info.project.name + '.png'), fullPage: true, animations: 'disabled' })
  }
  await page.goto('/')
  await expect(page.getByLabel('¿Qué quieres conseguir?', { exact: true })).toBeVisible()
  await capture('inicio')
  const goal = 'Prepara un resumen de lectura para hoy.'
  const response = await request.post('/v1/missions', { data: { goal, model: 'scripted' }, headers: { 'Idempotency-Key': crypto.randomUUID() } })
  expect(response.status()).toBe(202)
  const { id } = await response.json()
  await expect.poll(async () => (await (await request.get('/v1/missions/' + id)).json()).state).toBe('completed')
  await page.goto('/mision')
  await page.locator('.nx-list-mission').filter({ hasText: goal }).first().click()
  await expect(page.locator('.nx-result')).toBeVisible()
  await capture('entrega')
  await page.goto('/automatizaciones')
  await page.getByRole('button', { name: 'Nueva automatización', exact: true }).click()
  await capture('rutina')
})
