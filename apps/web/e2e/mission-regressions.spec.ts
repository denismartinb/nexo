import { test, expect } from './f1-fixture'
import { openMission } from './helpers'

test('el extracto del informe no muestra las marcas Markdown de su descripción', async ({ page, api }) => {
  const mission = api.seed('Sigue la final de la ACB y cuéntame el resultado', 'running')
  const article = await openMission(page, mission)
  await expect.poll(() => api.connected).toBe(1)
  const final = '## Final ACB\n\nA 7 de diciembre **no se juega ninguna final**. El **Valencia Basket** ganó por **3–1**.\n\n| Equipo | Resultado |\n| --- | --- |\n| Valencia | 3 |\n| Barça | 1 |'
  api.emit(mission, { type: 'message.completed', messageId: 'acb-final', role: 'assistant', text: final })
  api.emit(mission, { type: 'mission.completed', summary: final, artifactIds: [] })
  const card = article.getByRole('article').filter({ has: page.getByRole('button', { name: 'Abrir informe', exact: true }) })
  await expect(card).toContainText('no se juega ninguna final')
  await expect(card).not.toContainText('**')
})

test('una aprobación permanece en el hilo durante quince segundos', async ({ page, api }) => {
  const mission = api.seed('Aprueba el informe de biblioteca', 'waiting_user')
  const article = await openMission(page, mission)
  await expect(article.getByRole('button', { name: 'Aprobar', exact: true })).toBeVisible()
  await page.evaluate(id => {
    const target = document.getElementById('mission-' + id)!
    const monitor = { missing: false }; Object.assign(window, { attentionMonitor: monitor })
    new MutationObserver(() => { if (!target.textContent?.includes('Aprobar')) monitor.missing = true })
      .observe(target, { childList: true, subtree: true, characterData: true })
  }, mission.id)
  await expect.poll(() => api.connected).toBe(1)
  api.emit(mission, { type: 'status.changed', phrase: 'Tu aprobación sigue pendiente' })
  await page.waitForTimeout(15_000)
  expect(await page.evaluate(() => (window as unknown as { attentionMonitor: { missing: boolean } }).attentionMonitor.missing)).toBe(false)
  await article.getByRole('button', { name: 'Todavía no', exact: true }).click()
  await expect(article.getByRole('button', { name: 'Aprobar', exact: true })).toHaveCount(0)
})

test('no inventa progreso al planificar y cuenta solo pasos terminados', async ({ page, api }, info) => {
  const initial = api.seed('Aprueba el plan de lectura', 'running')
  expect(initial.events.some(event => event.type === 'plan.updated')).toBe(false)
  const article = await openMission(page, initial)
  await expect(article).toContainText('Entendiendo lo que necesitas')
  await expect(article.getByRole('progressbar')).toHaveCount(0)
  await expect(article.getByText(/de \d+ pasos/)).toHaveCount(0)
  await expect(article).not.toContainText('100%')
  await expect.poll(() => api.connected).toBe(1)
  api.ask(initial)
  await article.getByText('Ver progreso', { exact: true }).click()
  await expect(article.getByText('En espera · 1 de 2 pasos', { exact: true })).toBeVisible()
  const progress = article.getByRole('progressbar', { name: 'Pasos terminados' })
  await expect(progress).toHaveAttribute('value', '1')
  await expect(progress).toHaveAttribute('max', '2')
  if (info.project.name === 'mobile') {
    const card = (await article.getByRole('region', { name: 'Progreso del encargo' }).boundingBox())!
    const title = (await article.getByText('Consultar el contexto', { exact: true }).boundingBox())!
    expect(title.width).toBeGreaterThan(card.width * .6)
  }
  await article.getByRole('button', { name: 'Aprobar', exact: true }).click()
  await expect(article.getByText('Terminado · 2 de 2 pasos', { exact: true })).toBeVisible()
  await expect(article.getByRole('progressbar')).toHaveCount(1)
  await expect(progress).toHaveAttribute('value', '2')
})

test('el compositor crece sin tapar la entrega y el documento se descarga desde la hoja', async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const mission = api.seed('Prepara una guía de lectura')
  const article = await openMission(page, mission)
  const form = page.getByRole('form', { name: 'Responder a Nexo', exact: true })
  const download = article.getByRole('button', { name: 'Abrir documento', exact: true })
  await form.locator('textarea').fill('Una pregunta\n'.repeat(7))
  await download.scrollIntoViewIfNeeded()
  await download.click({ trial: true })
  const bounds = await download.boundingBox(), composer = await form.boundingBox()
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(composer!.y)
  await download.click()
  await expect(page).toHaveURL(/lienzo=document/)
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Descargar documento', exact: true }).click()])
  expect(file.suggestedFilename()).toBe('nexo-' + mission.id.slice(0, 8) + '.md')
  await page.getByRole('button', { name: 'Cerrar lienzo', exact: true }).click()
  await expect(download).toBeFocused()
})

test('solo ofrece el informe final y su tabla mantiene las celdas legibles', async ({ page, api }) => {
  const mission = api.seed('Comparar opciones del equipo', 'running')
  const draft = '## Borrador\n\n| Opción | Fuente | Ventaja | Límite |\n| --- | --- | --- | --- |\n| **Temporal** | A | B | C |'
  const final = draft.replace('Borrador', 'Comparación final').replace('Temporal', 'Definitiva')
  const article = await openMission(page, mission)
  await expect.poll(() => api.connected).toBe(1)
  api.emit(mission, { type: 'message.completed', messageId: 'draft', role: 'assistant', text: draft })
  await expect(article.getByRole('button', { name: 'Abrir informe' })).toHaveCount(0)
  await expect(article.getByRole('table')).toHaveCount(0)
  await expect(article.getByText('Temporal')).toHaveCount(0)
  api.emit(mission, { type: 'message.completed', messageId: 'final', role: 'assistant', text: final })
  api.emit(mission, { type: 'mission.completed', summary: final, artifactIds: [] })
  const open = article.getByRole('button', { name: 'Abrir informe', exact: true })
  await expect(open).toHaveCount(1)
  await expect(article.getByRole('table')).toHaveCount(0)
  await open.click()
  const cells = page.getByRole('table').getByRole('cell')
  await expect(cells.filter({ hasText: 'Definitiva' }).locator('strong')).toBeVisible()
  await expect(cells).toHaveCount(4)
  for (const cell of await cells.all()) {
    expect((await cell.boundingBox())!.width).toBeGreaterThanOrEqual(64)
    await expect(cell).not.toContainText('**')
  }
})

test('una comparativa presenta la recomendación, grafica el total mensual y conserva el seguimiento', async ({ page, api }) => {
  const mission = api.seed('Compara los costes mensuales con un gráfico', 'running')
  api.emit(mission, { type: 'mission.display', display: 'answer' })
  const final = '**Cálculo**\n\n| Plan | Cuota 5/12 | TOTAL mensual |\n| --- | --- | --- |\n| A | 5 € | 52,50 € |\n| B | 12 € | 49,50 € |\n\n' +
    'Se tuvieron en cuenta todas las cuotas del plan anual. '.repeat(15) + '\n\n**Recomendación:** elige B: cuesta 49,50 € al mes.'
  api.emit(mission, { type: 'message.completed', messageId: 'final-cost', role: 'assistant', text: final })
  api.emit(mission, { type: 'mission.completed', summary: final.slice(0, 700), artifactIds: [] })
  const article = await openMission(page, mission)
  await expect(article.getByText(/elige B: cuesta 49,50 € al mes/).first()).toBeVisible()
  await expect(article.getByText('Cálculo', { exact: true })).toHaveCount(0)
  await article.getByRole('button', { name: 'Ver gráfico' }).click()
  const metric = page.getByLabel('Comparar por')
  await expect(metric.locator('option:checked')).toHaveText('TOTAL mensual')
  await metric.selectOption({ label: 'Cuota 5/12' })
  await expect(metric.locator('option:checked')).toHaveText('Cuota 5/12')
  await page.getByRole('button', { name: 'Cerrar lienzo' }).click()
  await expect.poll(() => api.connected).toBe(1)
  api.emit(mission, { type: 'message.completed', messageId: 'question', role: 'user', text: '¿Cuál es el plazo?' })
  api.emit(mission, { type: 'message.completed', messageId: 'followup', role: 'assistant',
    text: '| Plan | Plazo |\n| --- | --- |\n| B | Doce meses |' })
  await expect(article.getByRole('cell', { name: 'Doce meses' })).toBeVisible()
})

test('muestra las respuestas de seguimiento con tabla tras completar la misión sin exponer borradores', async ({ page, api }) => {
  const mission = api.seed('Comparativa de tarifas eléctricas', 'running')
  const draft = '## Borrador\n\n| Tarifa | Total |\n| --- | --- |\n| Provisional | 99 € |'
  const final = '## Comparativa 250 kWh\n\n| Tarifa | Total |\n| --- | --- |\n| A | 52,50 € |\n| B | 49,50 € |'
  const followUp = '## Con 100 kWh/mes conviene Tarifa A\n\nAhorras **3,00 € al mes**.\n\n| Tarifa | Total |\n| --- | --- |\n| A | 24,00 € |\n| B | 27,00 € |'
  const article = await openMission(page, mission)
  await expect.poll(() => api.connected).toBe(1)
  api.emit(mission, { type: 'message.completed', messageId: 'draft', role: 'assistant', text: draft })
  await expect(article.getByRole('table')).toHaveCount(0)
  api.emit(mission, { type: 'message.completed', messageId: 'final', role: 'assistant', text: final })
  api.emit(mission, { type: 'mission.completed', summary: final, artifactIds: [] })
  await expect(article.getByRole('button', { name: 'Abrir informe', exact: true })).toHaveCount(1)
  await expect(article.getByRole('table')).toHaveCount(0)
  api.emit(mission, { type: 'message.completed', messageId: 'followup-user', role: 'user', text: '¿Y a 100 kWh al mes?' })
  api.emit(mission, { type: 'message.completed', messageId: 'followup-reply', role: 'assistant', text: followUp })
  await expect(article.getByText('¿Y a 100 kWh al mes?')).toBeVisible()
  await expect(article.getByRole('table')).toHaveCount(1)
  await expect(article.getByRole('cell', { name: '24,00 €' })).toBeVisible()
  await expect(article.getByText('Provisional')).toHaveCount(0)
})

test('el informe de noticias muestra el titular y el dato clave en el chat final', async ({ page, api }) => {
  const mission = api.seed('Resume las noticias con un PNG', 'running')
  const result = '## Noticias de hoy\n\n**Periodo:** hoy\n\n| Titular | Dato clave | Fuentes |\n| --- | --- | --- |\n| Abren dos bibliotecas | 120 plazas nuevas | Boletín |\n\n![Noticias](https://example.org/noticias.png)'
  api.emit(mission, { type: 'message.completed', messageId: 'news', role: 'assistant', text: result })
  api.emit(mission, { type: 'mission.completed', summary: result, artifactIds: [] })
  const article = await openMission(page, mission)
  await expect(article.getByText('Abren dos bibliotecas', { exact: true })).toBeVisible()
  await expect(article.getByText(/120 plazas nuevas/).first()).toBeVisible()
  await expect(article.getByText(/Periodo:/)).toHaveCount(0)
})
