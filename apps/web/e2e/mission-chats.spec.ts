import { test, expect } from './f1-fixture'
import { accessible, openMission } from './helpers'

test('responde solo a la misión abierta, aunque otra más reciente necesite aprobación', async ({ page, api }) => {
  const a = api.seed('Informe de lectura')
  const b = api.seed('Aprueba la comparación', 'waiting_user')
  const article = await openMission(page, a)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(a.goal)
  await expect(page.getByRole('article', { name: b.goal, exact: true })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Decisión pendiente', exact: true })).toHaveCount(0)
  const correction = 'Añade fuentes al informe de lectura.'
  // No hace falta pulsar «Responder»: el compositor pertenece a esta misión.
  await page.getByLabel('Pide lo que quieras', { exact: true }).fill(correction)
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  await expect(article).toContainText(correction)
  await expect(page).toHaveURL('/chat?m=' + a.id)
  expect(api.requests.filter(request => request.method === 'POST')).toEqual([
    { method: 'POST', path: '/v1/missions/' + a.id + '/messages', body: { text: correction } },
  ])
  expect(b.events.some(event => event.type === 'message.completed' && event.text === correction)).toBe(false)
  expect([...api.items.values()].every(item => item.state === 'open')).toBe(true)
  await accessible(page)
  await page.reload()
  await expect(article).toContainText(correction)
  await expect(page.getByRole('article', { name: b.goal, exact: true })).toHaveCount(0)
})

test('los chats conservan borradores distintos y no aceptan el lienzo de otra misión', async ({ page, api }) => {
  const a = api.seed('Lectura personal')
  const b = api.seed('Viaje personal')
  await openMission(page, a)
  const input = page.getByLabel('Pide lo que quieras', { exact: true })
  await input.fill('Borrador de lectura sin enviar')
  await page.getByRole('button', { name: 'Volver a Inicio', exact: true }).click()
  await page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name: /^Misiones/ }).click()
  const list = page.getByRole('region', { name: 'Misiones', exact: true })
  await expect(list).toBeVisible()
  await expect(page.getByLabel('Pide lo que quieras', { exact: true })).toHaveCount(0)
  await list.getByRole('button').filter({ hasText: b.goal }).click()
  await expect(input).toHaveValue('')
  await input.fill('Borrador del viaje sin enviar')
  await page.getByRole('button', { name: 'Volver a Inicio', exact: true }).click()
  await page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name: /^Misiones/ }).click()
  await list.getByRole('button').filter({ hasText: a.goal }).click()
  await expect(input).toHaveValue('Borrador de lectura sin enviar')
  await page.getByRole('button', { name: 'Volver a Inicio', exact: true }).click()
  await page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name: /^Misiones/ }).click()
  await accessible(page)
  await page.goto('/chat?m=' + a.id + '&lienzo=document:' + b.id)
  await expect(page.getByRole('article', { name: a.goal, exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cerrar lienzo', exact: true })).toHaveCount(0)
})
