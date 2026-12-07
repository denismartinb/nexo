import { expect, type APIRequestContext, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import type { Mission } from '../src/mission-types'

export async function createMission(request: APIRequestContext, goal: string): Promise<Mission> {
  const response = await request.post('/v1/missions', { data: { goal, model: 'scripted' }, headers: { 'Idempotency-Key': crypto.randomUUID() } })
  expect(response.status()).toBe(202)
  return response.json()
}
export async function openMission(page: Page, mission: Pick<Mission, 'id' | 'goal'>) {
  await page.goto('/chat?m=' + mission.id)
  const article = page.getByRole('article', { name: mission.goal, exact: true }).and(page.locator('#mission-' + mission.id))
  await expect(article).toBeVisible()
  return article
}
export async function waitForState(request: APIRequestContext, id: string, state: string) {
  await expect.poll(async () => (await (await request.get('/v1/missions/' + id)).json()).state).toBe(state)
}
export async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
  expect(violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([])
}
