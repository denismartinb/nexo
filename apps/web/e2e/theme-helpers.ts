import type { Page } from '@playwright/test'
export async function themeProfile(page: Page, initial: 'system' | 'light' | 'dark', firstName?: string) {
  let theme = initial
  await page.route('**/v1/me/settings', async route => {
    if (route.request().method() === 'PATCH') theme = route.request().postDataJSON().theme
    await route.fulfill({ json: { theme, ...(firstName ? { firstName } : {}) } })
  })
  await page.addInitScript(value => { if (!localStorage.getItem('nexo.theme')) localStorage.setItem('nexo.theme', value) }, initial)
}
