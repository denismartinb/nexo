import AxeBuilder from '@axe-core/playwright'
import { expect, test } from './f1-fixture'

// P17 · Las ejecuciones de una rutina con estado no van a la lista de misiones: su informe se ve en la rutina.
const routineId = 'rendimiento-web'
const rule = { id: routineId, title: 'Rendimiento de la web', active: true, nextAt: null, timezone: 'Europe/Madrid',
  instruction: 'Mide LCP, CLS e INP cada mañana', trigger: { kind: 'cron', expression: '0 8 * * *' },
  action: { kind: 'mission', goal: 'Mide LCP, CLS e INP cada mañana' } }
const at = Date.UTC(2026, 11, 8, 7)
const state = (outcome: 'completed' | 'budget') => ({ state: {
  plan: { text: '1. PageSpeed de https://example.com\n2. Email con las tres cifras', frozenAt: at - 86_400_000 },
  series: [{ at: at - 86_400_000, values: { LCP: 2.1 } }, { at, values: { LCP: 2.52, CLS: 0.05 } }],
  baseline: { values: { LCP: 2.1, CLS: 0.05 } }, units: { LCP: 's' },
  lastReport: { at, outcome, text: outcome === 'completed' ? 'LCP 2,52 s: un 20 % peor que la media de la semana.' : 'No pude terminar: se agotó el presupuesto de la ejecución.' },
  runs: { count: 2, failuresInRow: outcome === 'completed' ? 0 : 1 } } })

for (const outcome of ['completed', 'budget'] as const) test(`P17: la rutina enseña su último informe (${outcome})`, async ({ page }) => {
  await page.route('**/v1/automations', route => route.fulfill({ json: [rule] }))
  await page.route('**/v1/routines/' + routineId + '/state', route => route.fulfill({ json: state(outcome) }))
  await page.goto('/chat?rutina=' + routineId)
  const report = page.getByRole('region', { name: outcome === 'completed' ? 'Último informe' : 'No pude terminar' })
  await expect(report).toBeVisible()
  await expect(report.getByText(state(outcome).state.lastReport.text)).toBeVisible()
  const figures = report.getByRole('list', { name: 'Cifras de la última ejecución' })
  await expect(figures.getByText('LCP: 2,52 s')).toBeVisible()
  await expect(figures.getByText('al empezar: 2,1 s')).toBeVisible()
  await expect(figures.getByText('CLS: 0,05', { exact: true })).toBeVisible()
  await report.getByText('Plan que siguen las ejecuciones').click()
  await expect(report.getByText('1. PageSpeed de https://example.com')).toBeVisible()
  const axe = await new AxeBuilder({ page }).include('#chats-list').analyze()
  expect(axe.violations).toEqual([])
})

test('P17: sin estado (bandera apagada) la historia de la rutina queda como antes', async ({ page }) => {
  await page.route('**/v1/automations', route => route.fulfill({ json: [rule] }))
  await page.route('**/v1/routines/' + routineId + '/state', route => route.fulfill({ json: { state: null } }))
  await page.goto('/chat?rutina=' + routineId)
  await expect(page.getByRole('heading', { name: 'Rendimiento de la web' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Último informe' })).toHaveCount(0)
})
