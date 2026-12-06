import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

// These tests use the real memory/scripted API. No cloud account or external action.
test.use({ baseURL: 'http://127.0.0.1:8080' })

async function createMission(request: APIRequestContext, goal: string) {
  const response = await request.post('/v1/missions', {
    data: { goal, model: 'scripted' }, headers: { 'Idempotency-Key': crypto.randomUUID() },
  })
  expect(response.status()).toBe(202)
  return response.json()
}

async function openMission(page: Page, goal: string) {
  await page.goto('/mision')
  await page.locator('.nx-list-mission').filter({ hasText: goal }).click()
  await expect(page.getByRole('region', { name: 'Plan de la misión' })).toBeVisible()
}

test('una aprobación sigue en Atención durante 15 segundos con el detalle abierto', async ({ page, request }) => {
  const goal = `Aprueba el informe de biblioteca ${crypto.randomUUID().slice(0, 8)}`
  const mission = await createMission(request, goal)
  await expect.poll(async () => (await (await request.get(`/v1/missions/${mission.id}`)).json()).state).toBe('waiting')
  await openMission(page, goal)
  // Keep selected set while navigating away: its 1.2 s detail poll remains active.
  await page.evaluate(() => {
    history.pushState(null, '', '/atencion')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect(page).toHaveURL(/\/atencion$/)
  const card = page.locator('.nx-attention-card').filter({ hasText: goal })
  await expect(card.getByRole('button', { name: 'Aprobar', exact: true })).toBeVisible()
  // Observe every DOM mutation, not just snapshots at the start and end.
  await page.evaluate(goal => {
    const monitor = { missing: false }
    Object.assign(window, { attentionMonitor: monitor })
    const check = () => {
      const cards = Array.from(document.querySelectorAll('.nx-attention-card'))
      if (!cards.some(card => card.textContent?.includes(goal) && card.textContent?.includes('Aprobar'))) monitor.missing = true
    }
    new MutationObserver(check).observe(document.querySelector('main')!, { childList: true, subtree: true, characterData: true })
  }, goal)
  await page.waitForTimeout(15_000)
  expect(await page.evaluate(() => (window as unknown as { attentionMonitor: { missing: boolean } }).attentionMonitor.missing)).toBe(false)
  await expect(card.getByRole('button', { name: 'Aprobar', exact: true })).toBeVisible()
  await card.getByRole('button', { name: 'Rechazar', exact: true }).click()
  await expect(card).toHaveCount(0)
})

test('no inventa progreso al planificar y cuenta los pasos terminados', async ({ page, request }) => {
  const goal = `Aprueba el plan de lectura ${crypto.randomUUID().slice(0, 8)}`
  const initial = await createMission(request, goal)
  expect(initial.plan).toHaveLength(0)
  let planning = true
  // Hold the real creation snapshot so the otherwise brief planning state is deterministic.
  await page.route(`**/v1/missions/${initial.id}`, route => planning
    ? route.fulfill({ json: initial }) : route.continue())
  await openMission(page, goal)
  const plan = page.getByRole('region', { name: 'Plan de la misión' })
  await expect(plan).toContainText('Preparando el plan…')
  await expect(plan.getByRole('progressbar')).toHaveCount(0)
  await expect(plan).not.toContainText('100%')
  await expect.poll(async () => (await (await request.get(`/v1/missions/${initial.id}`)).json()).state).toBe('waiting')
  planning = false
  await expect(plan).toContainText('1 DE 2')
  await expect(plan.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
  const detail = await (await request.get(`/v1/missions/${initial.id}`)).json()
  const decision = detail.decisions.find((value: { choice?: string }) => !value.choice)
  await request.post(`/v1/decisions/${decision.id}/resolve`, { data: { version: decision.version, choice: 'approve' } })
  await expect(plan).toContainText('2 DE 2')
  await expect(plan.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
})

test('el compositor deja visibles y pulsables las acciones de la entrega en móvil', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const goal = `Prepara una guía de lectura ${crypto.randomUUID().slice(0, 8)}`
  const mission = await createMission(request, goal)
  await expect.poll(async () => (await (await request.get(`/v1/missions/${mission.id}`)).json()).state).toBe('completed')
  await openMission(page, goal)
  const form = page.locator('.nx-followup')
  const thread = page.locator('.nx-chat-thread')
  const reserved = () => thread.evaluate(element => parseFloat(getComputedStyle(element).paddingBottom))
  const height = () => form.evaluate(element => element.getBoundingClientRect().height)
  expect(await reserved()).toBeGreaterThanOrEqual(await height() + 23)
  // A taller composer must update the reserved space too (zoom / multiline input).
  await form.locator('textarea').evaluate(element => { element.style.height = '160px' })
  await expect.poll(reserved).toBeGreaterThanOrEqual(await height() + 23)
  const download = page.getByRole('button', { name: 'Descargar', exact: true })
  await download.scrollIntoViewIfNeeded()
  await download.click({ trial: true })
  const bounds = await download.boundingBox()
  const composer = await form.boundingBox()
  expect(bounds!.y + bounds!.height).toBeLessThan(composer!.y)
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()])
  expect(file.suggestedFilename()).toBe('resultado.txt')
})
