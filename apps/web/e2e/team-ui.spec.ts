// P27 · Ver progreso › Equipo (E-T1, E-T2) y Ajustes › Calidad, detrás de `team.ui`. La API es la de pruebas (f1-fixture);
// la bandera, el equipo y los ajustes se simulan aquí.
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, test } from './f1-fixture'

const view = {
  rows: [
    { id: 'plan', title: 'Planificar', model: 'Opus 5.5', search: false, state: 'hecho', costCents: 27, notes: [] },
    { id: 'research', title: 'Investigar', model: 'Opus 5.5', search: true, state: 'en curso', costCents: 0.4, notes: ['Sonnet 5.5 no está disponible aquí: Opus 5.5', 'Lo reviso con Opus 5.5 para asegurar el resultado'] },
    { id: 'write', title: 'Redactar la respuesta', model: 'Haiku 5.5', search: false, state: 'pendiente', costCents: 0, notes: [] },
  ],
  byModel: [{ model: 'Opus 5.5', calls: 6, costCents: 27.4 }, { model: 'Haiku 5.5', calls: 1, costCents: 0.2 }],
  totalCents: 27.6,
}
const flags = (page: Page, on: boolean) => page.route('**/v1/me/flags', route => route.fulfill({ json: { flags: on ? [{ name: 'team.ui', mode: 'on' }] : [] } }))

test('E-T1 y E-T2: una fila por hilo con modelo, estado y coste; la escalada se ve como actividad', async ({ page, api }) => {
  const mission = api.seed('Busca hoteles del 12 al 16 en el centro de Oviedo para 3 personas', 'running')
  await flags(page, true)
  const asked: string[] = []
  await page.route('**/v1/missions/*/team', route => { asked.push(route.request().url()); return route.fulfill({ json: view }) })
  await page.goto('/chat?m=' + mission.id)
  const article = page.locator('#mission-' + mission.id)
  await expect(article).toBeVisible()
  expect(asked, 'no se pide hasta abrir «Ver progreso»').toHaveLength(0)
  await article.getByText('Ver progreso').click()
  const team = article.getByRole('region', { name: 'Equipo' })
  await expect(team).toBeVisible()
  const rows = team.getByRole('list', { name: 'Hilos del encargo' }).getByRole('listitem')
  await expect(rows).toHaveCount(3)
  for (const part of ['Planificar', 'Opus 5.5', 'hecho', '0,27']) await expect(rows.nth(0)).toContainText(part)
  for (const part of ['Investigar', 'Opus 5.5 + búsqueda de Google', 'en curso', 'menos de 0,01']) await expect(rows.nth(1)).toContainText(part)
  // Tras la prueba en dev19: la fila heredaba la columna de 16 px de los pasos del plan y el texto salía letra a letra.
  const title = rows.nth(0).getByText('Planificar', { exact: true })
  expect((await title.boundingBox())!.height).toBeLessThan(40)
  expect((await rows.nth(0).boundingBox())!.height).toBeLessThan(80)
  await expect(rows.nth(1)).toContainText('Lo reviso con Opus 5.5 para asegurar el resultado')
  await expect(rows.nth(1)).toContainText('Sonnet 5.5 no está disponible aquí: Opus 5.5')
  const costs = team.getByRole('table', { name: 'Coste por modelo' })
  await expect(costs.getByRole('row', { name: /Opus 5\.5/ })).toContainText('0,27')
  await expect(costs.getByRole('row', { name: /Total/ })).toContainText('0,28')
  // Ningún nombre de modelo fuera de Ver progreso › Equipo.
  const outside = await article.evaluate(node => { const clone = node.cloneNode(true) as HTMLElement; clone.querySelectorAll('section[aria-labelledby^="equipo-"]').forEach(s => s.remove()); return clone.innerText })
  expect(outside).not.toMatch(/Opus|Sonnet|Haiku|Fable|Gemini/)
  const axe = await new AxeBuilder({ page }).include('#mission-' + mission.id).analyze()
  expect(axe.violations).toEqual([])
})

test('P27: sin `team.ui` no hay sección Equipo ni se pide', async ({ page, api }) => {
  const mission = api.seed('Busca hoteles en Oviedo', 'running')
  await flags(page, false)
  let asked = 0
  await page.route('**/v1/missions/*/team', route => { asked++; return route.fulfill({ status: 404, json: {} }) })
  await page.goto('/chat?m=' + mission.id)
  const article = page.locator('#mission-' + mission.id)
  await article.getByText('Ver progreso').click()
  await expect(article.getByRole('region', { name: 'Progreso del encargo' })).toBeVisible()
  await expect(article.getByRole('region', { name: 'Equipo' })).toHaveCount(0)
  expect(asked).toBe(0)
})

test('Ajustes › Calidad: Automática, Máxima siempre y Ahorro sustituyen al modelo preferido', async ({ page }) => {
  await flags(page, true)
  const saved: unknown[] = []
  let current = 'auto'
  await page.route('**/v1/me/settings', route => {
    if (route.request().method() === 'PATCH') { const body = route.request().postDataJSON(); saved.push(body); current = body.teamQuality ?? current }
    return route.fulfill({ json: { theme: 'light', teamQuality: current } })
  })
  await page.goto('/chat?ajustes=1')
  await page.getByText('Calidad', { exact: true }).click()
  const group = page.getByRole('group', { name: 'Calidad' })
  await expect(group.getByRole('button', { name: 'Automática' })).toHaveAttribute('aria-pressed', 'true')
  await group.getByRole('button', { name: 'Ahorro' }).click()
  await expect(group.getByRole('button', { name: 'Ahorro' })).toHaveAttribute('aria-pressed', 'true')
  expect(saved).toEqual([{ teamQuality: 'ahorro' }])
  await expect(page.getByText('Modelo y proveedor')).toHaveCount(0)
  await expect(page.getByText('Calidad de las respuestas')).toHaveCount(0)
  const settings = await page.locator('main').innerText()
  expect(settings).not.toMatch(/Opus|Haiku|Fable|Gemini/)
  const axe = await new AxeBuilder({ page }).analyze()
  expect(axe.violations).toEqual([])
})
