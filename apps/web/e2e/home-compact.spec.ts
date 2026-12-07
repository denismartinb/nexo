import { test, expect } from './f1-fixture'

test('Inicio resume los pendientes en tres tarjetas y conserva el acceso al resto', async ({ page, api }) => {
  for (let i = 0; i < 5; i++) api.seed('Preparar el viaje ' + i + '. ' + 'Este detalle pertenece a la misión, no a Inicio. '.repeat(20), 'waiting_user')
  const instruction = 'INSTRUCCIÓN_INTERNA_PARA_REDACTAR_EL_BORRADOR'
  const item = api.items.values().next().value!
  if (item.preview?.type === 'text') item.preview.content = instruction.repeat(20)
  await page.goto('/')
  const pending = page.getByRole('region', { name: 'Necesita tu OK', exact: true })
  await expect(pending.getByRole('article')).toHaveCount(3)
  await expect(pending.getByText(instruction, { exact: true })).not.toBeVisible()
  for (const card of await pending.getByRole('article').all()) {
    expect((await card.boundingBox())!.height).toBeLessThan(280)
    expect((await card.getByRole('heading', { level: 3 }).innerText()).length).toBeLessThanOrEqual(88)
  }
  await pending.getByRole('button', { name: 'Ver todas las misiones pendientes' }).click()
  await expect(page).toHaveURL(/\/misiones$/)
})
