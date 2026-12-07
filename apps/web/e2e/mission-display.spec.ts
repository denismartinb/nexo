import { test, expect } from './f1-fixture'
import { openMission } from './helpers'

test('la línea viva se actualiza en su sitio y deja ver los pasos al plegarse', async ({ page, api }, info) => {
  const mission = api.seed('Revisa mis correos de hoy', 'running')
  api.emit(mission, { type: 'mission.display', display: 'line' })
  api.emit(mission, { type: 'line.updated', line: { phrase: 'Leyendo los correos de hoy…', done: false, steps: [] } })
  const article = await openMission(page, mission)
  await expect(article.getByText('Leyendo los correos de hoy…')).toBeVisible()
  await expect(article.getByText('Ver progreso')).toHaveCount(0)
  await expect.poll(() => api.connected).toBe(1)
  api.emit(mission, { type: 'line.updated', line: { phrase: 'Correos revisados', summary: 'Revisé tus correos',
    done: true, steps: [{ title: 'Encontré seis hilos nuevos', sub: 'Dos necesitan respuesta' }] } })
  const line = article.getByText(/Revisé tus correos · \d+ s/)
  await expect(line).toHaveCount(1)
  await expect(article.getByText('Encontré seis hilos nuevos')).toBeHidden()
  await line.click()
  await expect(article.getByText('Encontré seis hilos nuevos')).toBeVisible()
  if (info.project.name === 'mobile' && process.env.NEXO_V21_CAPTURES)
    await page.screenshot({ path: process.env.NEXO_V21_CAPTURES + '/linea-viva.png', animations: 'disabled' })
})

test('una salida aparece en el hilo y prepara una acción sin darla por aprobada', async ({ page, api }, info) => {
  const mission = api.seed('Prepara un correo', 'completed')
  api.emit(mission, { type: 'thread.item', item: { kind: 'output', id: 'draft', at: Date.now(),
    component: 'email', props: { title: 'Borrador del correo', to: 'ana@example.com', subject: 'Agenda', body: 'Hola, Ana.' } } })
  const article = await openMission(page, mission)
  const card = article.getByRole('region', { name: 'Borrador del correo' })
  await expect(card.getByText('ana@example.com')).toBeVisible()
  await card.getByLabel('Asunto').fill('Agenda revisada')
  if (info.project.name === 'mobile' && process.env.NEXO_V21_CAPTURES)
    await page.screenshot({ path: process.env.NEXO_V21_CAPTURES + '/salida-correo.png', animations: 'disabled' })
  const pending = page.waitForRequest(request => request.url().endsWith('/messages') && request.method() === 'POST')
  await card.getByRole('button', { name: 'Enviar · necesita tu OK' }).click()
  const request = await pending
  expect(request.headers()['idempotency-key']).toBeTruthy()
  expect(request.postDataJSON().text).toContain('pídeme aprobación antes de ejecutarla')
  expect(request.postDataJSON().text).toContain('Agenda revisada')
})
