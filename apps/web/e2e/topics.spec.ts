import { expect, test } from '@playwright/test'

test('Temas muestra la última medición y tendencia, y desaparece si no hay monitores', async ({ page }) => {
  let rules = [{
    id: 'ventas', title: 'Ventas', active: true, nextAt: null,
    trigger: { kind: 'monitor', format: 'json' },
    action: { kind: 'notice', text: 'Cambio en las ventas.' },
    observations: [{ at: 1800000000000, value: 12 }, { at: 1800000060000, value: 14 }],
  }, { id: 'web', title: 'Tu web', active: true, nextAt: null,
    trigger: { kind: 'monitor', format: 'json' }, action: { kind: 'notice', text: 'Visitas recientes.' },
    observations: [] }]
  await page.route('**/v1/automations', route => route.fulfill({ json: rules }))
  await page.goto('/')
  const news = page.getByRole('region', { name: 'Novedades', exact: true })
  const chart = news.getByRole('img', { name: 'Tendencia de las últimas observaciones' })
  await expect(chart).toBeVisible()
  await expect(chart).toHaveCSS('height', '46px')
  const topic = news.getByRole('button', { name: 'Ventas', exact: true })
  const card = news.getByRole('article').filter({ has: page.getByRole('button', { name: 'Ventas', exact: true }) })
  await expect(card).toContainText('14')
  await expect(card.getByRole('switch')).toHaveCount(0)
  await topic.click()
  const detail = page.getByRole('region', { name: 'Detalle del tema' })
  await expect(detail.getByText('Último dato: 14')).toBeVisible()
  await expect(detail.getByRole('switch', { name: 'Ventas' })).toBeChecked()
  await expect(page.getByText('Sube respecto a la observación anterior.').filter({ visible: true })).toBeVisible()
  rules = []
  await page.goto('/')
  await expect(page.getByRole('region', { name: 'Tu día' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Tus temas' })).toHaveCount(0)
  await expect(page.getByText('Último dato: 14')).toHaveCount(0)
})

test('el carrusel de Tu día no recorta sus filtros de escritorio', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'Móvil muestra grupos en lugar de filtros.')
  const rules = Array.from({ length: 8 }, (_, id) => ({
    id: String(id), title: 'Tema ' + id, active: true, nextAt: null,
    trigger: { kind: 'monitor', format: 'json' }, action: { kind: 'notice', text: 'Observación' },
  }))
  await page.route('**/v1/automations', route => route.fulfill({ json: rules }))
  await page.goto('/')
  const day = page.getByRole('region', { name: 'Tu día' })
  await expect(day.getByRole('button', { name: 'Tema 0', exact: true })).toBeVisible()
  await expect(day.getByRole('heading', { name: 'Rutinas', exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('Tu día alinea las tarjetas y sus botones sin desplazar la pantalla a 1568×902', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'Móvil muestra los encargos en una lista.')
  await page.setViewportSize({ width: 1568, height: 902 })
  const nodes = Array.from({ length: 3 }, (_, index) => ({
    id: String(index), title: 'Un paso del encargo ' + index, instruction: 'Continuar el encargo.', risks: [], dependsOn: [],
  }))
  const missions = [
    'Comprueba la web',
    'Recuerda en una hora que tengo que preparar la cena para varias personas',
    'Compara las ventas online de octubre con las del mes anterior, por tienda, comarca y tiempo de envío',
    'Diseña un cartel',
    'Redacta una guía breve para organizar una biblioteca de artículos',
    'Haz una tabla de contenidos con ideas para cada día de esta semana y la siguiente',
  ].map((goal, index) => ({
    id: String(index + 1).repeat(64), goal, state: index < 3 ? 'running' : 'completed',
    plan: [{ version: 1, reason: 'Contrasta las fuentes disponibles y prepara un resumen con datos claros y comparables.', nodes }],
    steps: {}, decisions: [], events: [], chat: [],
  }))
  await page.route('**/v1/day', route => route.fulfill({ json: { missions, pending: 0, working: 3 } }))
  await page.route('**/v1/timeline', route => route.fulfill({ json: { missions, nextCursor: null } }))
  await page.goto('/')
  const day = page.getByRole('region', { name: 'Tu día' })
  const cards = day.getByRole('region', { name: 'Misiones', exact: true }).getByRole('button').filter({ has: page.locator('h3') })
  await expect(cards).toHaveCount(6)
  for (const card of await cards.all()) {
    await card.scrollIntoViewIfNeeded()
    await expect(card).toBeInViewport({ ratio: 1 })
    expect((await card.boundingBox())!.width).toBeGreaterThan(200)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('cada filtro de Tu día explica qué falta cuando está vacío', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'Móvil muestra grupos en lugar de filtros.')
  await page.route('**/v1/automations', route => route.fulfill({ json: [] }))
  await page.route('**/v1/day', route => route.fulfill({ json: { missions: [], pending: 0, working: 0 } }))
  await page.route('**/v1/timeline', route => route.fulfill({ json: { missions: [] } }))
  await page.goto('/')
  const day = page.getByRole('region', { name: 'Tu día' })
  for (const filter of ['Todas', 'En curso', 'Hechas']) {
    await day.getByRole('group', { name: 'Filtrar misiones' }).getByRole('button', { name: filter, exact: true }).click()
    await expect(day.getByText('Cuando me pidas algo, lo verás aquí.', { exact: true })).toBeVisible()
  }
  await expect(day.getByRole('heading', { name: 'Novedades', exact: true })).toBeVisible()
  await expect(day.getByRole('heading', { name: 'Rutinas', exact: true })).toBeVisible()
})
