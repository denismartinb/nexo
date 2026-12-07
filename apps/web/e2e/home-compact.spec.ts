import { test, expect } from './f1-fixture'

for (const narrow of [false, true]) test('Inicio resume los pendientes en tres tarjetas y conserva el acceso al resto' + (narrow ? ' a 320 px' : ''), async ({ page, api }) => {
  if (narrow) await page.setViewportSize({ width: 320, height: 844 })
  const missions = Array.from({ length: 5 }, (_, i) => api.seed('Preparar el viaje ' + i + '. ' + 'Este detalle pertenece a la misión, no a Inicio. '.repeat(20), 'waiting_user'))
  const instruction = 'INSTRUCCIÓN_INTERNA_PARA_REDACTAR_EL_BORRADOR'
  const item = api.items.values().next().value!
  if (item.preview?.type === 'text') item.preview.content = instruction.repeat(20)
  await page.goto('/')
  const pending = page.getByRole('region', { name: 'Necesita tu OK', exact: true })
  await expect(pending.getByRole('article')).toHaveCount(3)
  const header = (await pending.locator(':scope > header').boundingBox())!
  for (const control of [pending.getByText('5 pendientes', { exact: true }), pending.getByRole('button', { name: 'Ver todas las misiones pendientes' })]) {
    const box = (await control.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(header.x)
    expect(box.x + box.width).toBeLessThanOrEqual(header.x + header.width)
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width - 24)
  }
  await expect(pending.getByText(instruction, { exact: true })).not.toBeVisible()
  for (const card of await pending.getByRole('article').all()) {
    expect((await card.boundingBox())!.height).toBeLessThan(280)
    expect((await card.getByRole('heading', { level: 3 }).innerText()).length).toBeLessThanOrEqual(88)
  }
  await pending.getByRole('button', { name: 'Ver todas las misiones pendientes' }).click()
  await expect(page).toHaveURL(/\/misiones$/)
  const list = page.getByRole('region', { name: 'Misiones', exact: true })
  await expect(list.getByRole('listitem')).toHaveCount(5)
  for (const row of await list.getByRole('listitem').all()) {
    expect((await row.boundingBox())!.height).toBeLessThan(180)
    expect((await row.locator('strong').innerText()).length).toBeLessThanOrEqual(88)
  }
  await list.getByRole('listitem').first().getByRole('button').first().click()
  await expect(page).toHaveURL(/\/chat\?m=/)
  const selected = new URL(page.url()).searchParams.get('m')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(missions.find(mission => mission.id === selected)!.goal)
})
