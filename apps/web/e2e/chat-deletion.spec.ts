import { expect, test } from '@playwright/test'
import { createMission, waitForState } from './helpers'

test('la papelera permite deshacer y después borra de Tus chats y Tu día', async ({ page, request }, info) => {
  const goal = 'Aprueba la revisión del chat ' + info.project.name
  const mission = await createMission(request, goal)
  await waitForState(request, mission.id, 'waiting')
  await page.goto('/chat')
  const row = page.getByRole('listitem').filter({ hasText: goal })
  const trash = row.getByRole('button', { name: 'Borrar chat', exact: true })
  await expect(trash).toHaveCSS('opacity', info.project.name === 'desktop' ? '0' : '1')
  if (info.project.name === 'desktop') {
    await trash.focus()
    await expect(trash).toHaveCSS('opacity', '1')
  }
  await trash.click()
  await expect(row).toHaveCount(0)
  await page.getByRole('button', { name: 'Deshacer' }).click()
  await expect(row).toBeVisible()
  expect((await request.get('/v1/missions/' + mission.id)).status()).toBe(200)

  const deleted = page.waitForResponse(response => response.request().method() === 'DELETE' &&
    new URL(response.url()).pathname === '/v1/missions/' + mission.id)
  await trash.click()
  await page.getByRole('button', { name: 'Inicio', exact: true }).first().click()
  const day = page.getByRole('region', { name: 'Tu día' })
  await expect(day).toBeVisible()
  await expect(day.getByText(goal, { exact: true })).toHaveCount(0)
  expect((await deleted).ok()).toBe(true)
  expect((await request.get('/v1/missions/' + mission.id)).status()).toBe(404)
  await page.goto('/chat')
  await expect(page.getByRole('heading', { name: 'Tus chats' })).toBeVisible()
  await expect(row).toHaveCount(0)
})
