import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

async function mission(request: APIRequestContext, goal: string) {
  const response = await request.post('/v1/missions', { data: { goal, model: 'scripted' }, headers: { 'Idempotency-Key': crypto.randomUUID() } })
  expect(response.status()).toBe(202)
  return response.json()
}
async function open(page: Page, goal: string) {
  await page.goto('/mision')
  await page.locator('.nx-list-mission').filter({ hasText: goal }).click()
  await expect(page.getByRole('region', { name: 'Plan de la misión' })).toBeVisible()
}
async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
  expect(violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([])
}

test('crea desde el compositor, entrega y permite corregir por chat', async ({ page, request }) => {
  const goal = `Prepara un informe de lectura ${crypto.randomUUID().slice(0, 8)}`
  await page.goto('/')
  await expect(page.locator('.nx-composer').getByLabel('Modelo', { exact: true })).toHaveValue('scripted')
  await accessible(page)
  await page.getByLabel('¿Qué quieres conseguir?', { exact: true }).fill(goal)
  await page.getByRole('button', { name: 'Iniciar misión' }).click()
  await expect(page).toHaveURL(/\/mision\/[a-f0-9]{64}$/)
  await expect(page.getByText('Resultado preparado y guardado en la misión')).toBeVisible()
  await expect(page.locator('.nx-result')).toContainText('Respuesta del proveedor de pruebas')
  await accessible(page)
  const correction = 'Añade una conclusión sobre accesibilidad.'
  await page.getByLabel('Nuevo encargo o pregunta', { exact: true }).fill(correction)
  await page.locator('.nx-followup').getByRole('button', { name: 'Enviar', exact: true }).click()
  await expect(page.locator('.nx-chat-thread')).toContainText(correction)
  await expect.poll(async () => {
    const rows = await (await request.get('/v1/missions')).json()
    const item = rows.find((value: { goal: string }) => value.goal === goal)
    const detail = await (await request.get('/v1/missions/' + item.id)).json()
    return detail.chat.at(-1)?.role
  }).toBe('assistant')
  await page.reload()
  await expect(page.locator('.nx-chat-thread')).toContainText(correction)
  await page.goto('/atencion')
  await expect(page).toHaveURL(/\/atencion$/)
  await page.goBack()
  await expect(page.locator('.nx-chat-thread')).toContainText(correction)
})

for (const choice of ['approve', 'reject'] as const) test(`una decisión explícita ${choice === 'approve' ? 'continúa' : 'detiene'} la acción`, async ({ page, request }) => {
  const goal = `Aprueba el informe ${choice} ${crypto.randomUUID().slice(0, 8)}`
  const created = await mission(request, goal)
  await expect.poll(async () => (await (await request.get('/v1/missions/' + created.id)).json()).state).toBe('waiting')
  await open(page, goal)
  const action = page.getByRole('button', { name: choice === 'approve' ? 'Aprobar' : 'Rechazar', exact: true })
  await expect(action).toBeVisible()
  await accessible(page)
  await action.click()
  await expect.poll(async () => (await (await request.get('/v1/missions/' + created.id)).json()).state).toBe(choice === 'approve' ? 'completed' : 'failed')
  const detail = await (await request.get('/v1/missions/' + created.id)).json()
  expect(detail.decisions[0].choice).toBe(choice)
  expect(detail.steps.entrega.state).toBe(choice === 'approve' ? 'done' : 'rejected')
})

test('crea una rutina real y permite pausarla', async ({ page, request }) => {
  const title = 'Lectura diaria ' + crypto.randomUUID().slice(0, 8)
  await page.goto('/automatizaciones')
  await page.getByRole('button', { name: 'Nueva automatización', exact: true }).click()
  await page.getByLabel('Nombre', { exact: true }).fill(title)
  await page.getByLabel('Intervalo en minutos', { exact: true }).fill('1440')
  await page.getByLabel('Objetivo', { exact: true }).fill('Prepara un resumen de lectura.')
  await accessible(page)
  await page.getByRole('button', { name: 'Guardar', exact: true }).click()
  const card = page.locator('.nx-automation-card').filter({ hasText: title })
  await expect(card).toBeVisible()
  await card.getByRole('button', { name: 'Pausar', exact: true }).click()
  await expect(card.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
  const rules = await (await request.get('/v1/automations')).json()
  expect(rules.find((rule: { title: string }) => rule.title === title).active).toBe(false)
  await accessible(page)
})

for (const [hash, heading] of [['actividad', 'Actividad'], ['ajustes', 'Ajustes'], ['atencion', 'Atención'], ['mision', 'Misiones']] as const) {
  test(`accesibilidad de ${heading}`, async ({ page }) => {
    await page.goto('/' + hash)
    await expect(page.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible()
    await accessible(page)
  })
}
