import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test, expect } from '@playwright/test'
import { createMission, openMission, waitForState } from './helpers'
import { themeProfile } from './theme-helpers'

for (const theme of ['light', 'dark'] as const) test(`regenera capturas Brisa ${theme} con datos reales @screenshots`, async ({ page, request }, info) => {
  test.skip(process.env.NEXO_SCREENSHOTS !== '1', 'Solo el comando screenshots regenera las capturas.')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await themeProfile(page, theme)
  const folder = resolve('../../screenshots')
  await mkdir(folder, { recursive: true })
  const capture = async (name: string) => {
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: resolve(folder, name + (theme === 'dark' ? '-noche' : '') + '-' + info.project.name + '.png'), fullPage: true, animations: 'disabled' })
  }
  const mission = await createMission(request, 'Aprueba el informe de lectura para hoy.')
  await waitForState(request, mission.id, 'waiting')
  await page.goto('/')
  await expect(page.getByLabel('Pide lo que quieras', { exact: true })).toBeVisible()
  await capture('brisa-inicio')
  const article = await openMission(page, mission)
  await expect(article.getByRole('button', { name: 'Aprobar', exact: true })).toBeVisible()
  await capture('brisa-chat')
  await article.getByRole('button', { name: 'Aprobar', exact: true }).click()
  await waitForState(request, mission.id, 'completed')
  await article.getByRole('button', { name: 'Abrir documento', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Descargar documento', exact: true })).toBeVisible()
  await capture('brisa-lienzo')
})
