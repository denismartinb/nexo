import { expect, test } from '@playwright/test'
import { createMission } from './helpers'

test('Brisa muestra en Ajustes la decisión registrada con su autor', async ({ page, request }) => {
  const mission = await createMission(request, 'Aprueba el informe de auditoría')
  await expect.poll(async () => (await (await request.get('/v1/missions/' + mission.id)).json()).state).toBe('waiting')
  const detail = await (await request.get('/v1/missions/' + mission.id)).json()
  const decision = detail.decisions[0]
  expect((await request.post('/v1/decisions/' + decision.id + '/resolve', {
    data: { choice: 'approve', version: decision.version },
  })).status()).toBe(200)

  await page.goto('/chat?ajustes=1')
  await page.locator('summary').getByText('Registro de auditoría', { exact: true }).click()
  const audit = page.getByRole('region', { name: 'Registro de auditoría' })
  const entry = audit.getByRole('listitem').filter({ has: page.getByTitle(decision.id) })
  await expect(entry).toContainText('Decisión de misión')
  await expect(entry).toContainText('Aprobada')
  await expect(entry).toContainText('Tú')
})
