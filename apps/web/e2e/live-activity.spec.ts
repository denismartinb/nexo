import { test, expect } from './f1-fixture'
import { openMission } from './helpers'

// Prueba en dev19 (9-dic): durante minutos solo se veía «Entendiendo lo que necesitas» o nada (con la ficha en marcha).
test('mientras trabaja se ve lo que hace ahora mismo, también con la ficha en marcha', async ({ page, api }) => {
  const mission = api.seed('Busca hotel en Oviedo', 'running')
  api.emit(mission, { type: 'mission.display', display: 'ficha', template: 'trip' })
  api.emit(mission, { type: 'ficha.proposed', proposal: { template: 'trip', title: 'Hotel en Oviedo', facts: ['3 personas'], parts: ['hotel'] } })
  api.emit(mission, { type: 'ficha.started' })
  const article = await openMission(page, mission)
  await expect(article.getByText('Voy a preparar')).toHaveCount(0)
  await expect.poll(() => api.connected).toBe(1)
  api.emit(mission, { type: 'tool.started', toolUseId: 't1', tool: 'web_search', summary: 'Buscando: hotel triple Oviedo' })
  await expect(article.getByRole('status').filter({ hasText: 'Buscando: hotel triple Oviedo' })).toBeVisible()
  api.emit(mission, { type: 'tool.completed', toolUseId: 't1', tool: 'web_search', ok: true, summary: 'Buscando: hotel triple Oviedo' })
  api.emit(mission, { type: 'tool.started', toolUseId: 't2', tool: 'web_fetch', summary: 'Consultando: www.kayak.es' })
  await expect(article.getByRole('status').filter({ hasText: 'Consultando: www.kayak.es' })).toBeVisible()
})
