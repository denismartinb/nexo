import { openSettings } from './v21-helpers'
import { expect, test } from '@playwright/test'
import { createMission, openMission, waitForState } from './helpers'

test('recuerda una preferencia en otra misión, permite editarla y convierte una sugerencia en misión', async ({ page, request }, info) => {
  test.skip(info.project.name !== 'desktop', 'El servidor local comparte la misma cuenta entre proyectos.')
  const first = await createMission(request, 'Siempre en inglés')
  const thread = await openMission(page, first)
  await expect(thread.getByText('Recordaré que Siempre en inglés')).toBeVisible()

  const second = await createMission(request, 'Confirma que el proyecto está listo')
  await waitForState(request, second.id, 'completed')
  const result = await (await request.get('/v1/missions/' + second.id)).json()
  expect(result.result).toContain('Here is the result of your request.')

  const waiting = await createMission(request, 'Necesito resolver un bloqueo en la planificación')
  await waitForState(request, waiting.id, 'waiting')
  await openSettings(page)
  await page.getByRole('button', { name: 'Editar: Siempre en inglés' }).click()
  await page.getByLabel('Editar recuerdo').fill('Prefiero informes breves')
  await page.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(page.getByRole('button', { name: 'Editar: Prefiero informes breves' })).toBeVisible()
  const toggle = page.getByRole('checkbox', { name: 'Activar repaso diario' })
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect.poll(async () => (await (await request.get('/v1/me/suggestions')).json()).suggestions.length).toBeGreaterThan(0)
  await page.goto('/')
  const suggestions = page.getByRole('region', { name: 'Sugerencias de tu repaso' })
  await expect(suggestions.getByText('Revisar las misiones en pausa o espera')).toBeVisible()
  await suggestions.getByRole('listitem').filter({ hasText: 'Revisar las misiones en pausa o espera' }).getByRole('button', { name: 'Hazlo' }).click()
  await expect(page).toHaveURL(/\/chat\?m=[a-f0-9]{64}$/)
  await expect(page.getByRole('heading', { name: /Revisa mis misiones en pausa o espera/ })).toBeVisible()
  await request.patch('/v1/me/review', { data: { enabled: false } })
  const memories = await (await request.get('/v1/me/memory')).json()
  const edited = memories.find((item: { id: string; text: string }) => item.text === 'Prefiero informes breves')
  await request.delete('/v1/me/memory/' + edited.id)
})
