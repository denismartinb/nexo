import { test, expect } from '@playwright/test'
import { createMission, openMission } from './helpers'

test('el lienzo abierto refleja los proyectos recibidos sin reabrirlo', async ({ page, request }) => {
  const mission = await createMission(request,
    'Hazme una web para mi estudio con mis 6 últimos proyectos. Prepara solo un borrador local; no publiques. Pídeme los proyectos que falten.')
  const article = await openMission(page, mission)
  await article.getByRole('button', { name: 'Abrir vista previa', exact: true }).click()
  const preview = page.locator('iframe[title="Vista previa web"]').contentFrame()
  await expect(preview.getByText('Borrador provisional · proyectos pendientes: 6')).toBeVisible()

  const sendProjects = async (text: string, state: string) => {
    const response = await request.post('/v1/missions/' + mission.id + '/chat', { data: { text } })
    expect(response.status()).toBe(200)
    expect((await response.json()).state).toBe(state)
  }
  await sendProjects('1. Biblioteca\n2. Mercado\n3. Parque', 'waiting')
  await expect(article).toContainText('3 proyectos que faltan')
  await expect(preview.getByText('Borrador provisional · proyectos pendientes: 3')).toBeVisible()
  await expect(preview.getByRole('listitem')).toHaveText(['Biblioteca', 'Mercado', 'Parque'])

  await page.getByRole('button', { name: 'Abrir en pantalla completa' }).click()
  const fullscreen = page.locator('iframe[title="Vista previa web a pantalla completa"]').contentFrame()
  await expect(fullscreen.getByText('Borrador provisional · proyectos pendientes: 3')).toBeVisible()
  await sendProjects('4. Pasarela\n5. Plaza\n6. Casa', 'completed')
  await expect(fullscreen.getByRole('listitem')).toHaveText(['Biblioteca', 'Mercado', 'Parque', 'Pasarela', 'Plaza', 'Casa'])
  await expect(fullscreen.getByText('Borrador provisional', { exact: false })).toHaveCount(0)
})
