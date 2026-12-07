import { openSettings } from './v21-helpers'
import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { themeProfile } from './theme-helpers'
import { createMission, openMission, waitForState } from './helpers'

test('Noche arranca oscura bajo CSP, respeta la paleta y no mueve ni reinicia la Z al alternar', async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await themeProfile(page, 'dark', 'Denis')
  await page.addInitScript(() => {
    const original = CanvasRenderingContext2D.prototype.fill
    CanvasRenderingContext2D.prototype.fill = function (...args: Parameters<typeof original>) {
      if (this.canvas.parentElement?.getAttribute('aria-label') === 'Nexo, todo en marcha') (window as any).__zColor = this.fillStyle
      return original.apply(this, args)
    }
  })
  const response = await page.goto('/', { waitUntil: 'domcontentloaded' })
  expect(response?.headers()['content-security-policy']).toContain("'sha256-")
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(22, 26, 32)')
  await info.attach('arranque-oscuro-DOMContentLoaded', { body: await page.screenshot(), contentType: 'image/png' })
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hola, Denis ¿Qué necesitas?')
  await page.evaluate(() => document.fonts.ready)
  await expect.poll(() => page.evaluate(() => (window as any).__zColor)).toBe('#e6eaf0')
  const hero = page.getByRole('region', { name: 'Nexo, todo en marcha' })
  const snapshot = () => hero.evaluate(element => {
    const rect = (node: Element) => { const box = node.getBoundingClientRect(); return [box.x, box.y, box.width, box.height] }
    return { hero: rect(element), word: rect(element.querySelector('[aria-hidden="true"]:has(span)')!), canvas: rect(element.querySelector('canvas')!) }
  })
  const dark = await snapshot()
  const canvas = await hero.locator('canvas').last().elementHandle()
  const palette = await hero.evaluate(element => {
    const css = getComputedStyle(element), root = getComputedStyle(document.documentElement)
    return { background: css.backgroundColor, texture: css.backgroundImage, size: css.backgroundSize,
      ink: root.getPropertyValue('--nx-ink').trim(), accent: root.getPropertyValue('--nx-accent').trim(), surface: root.getPropertyValue('--nx-surface').trim(), halo: root.getPropertyValue('--nx-orb-halo-default-rgb').trim() }
  })
  expect(palette).toMatchObject({ background: 'rgb(28, 33, 41)', size: '100% 100%, 7px 7px', ink: '#E6EAF0', accent: '#FF6A3D', surface: '#232934', halo: '255, 106, 61' })
  expect(palette.texture).toContain('circle at 50% 40%')
  const expectedTexture = await page.evaluate(() => {
    const probe = document.createElement('div')
    probe.style.backgroundImage = 'radial-gradient(circle at 50% 40%, rgba(255,255,255,0) 0, rgba(0,0,0,.38) 78%), radial-gradient(rgba(230,234,240,.10) 1.3px, transparent 1.7px)'
    document.body.append(probe)
    const value = getComputedStyle(probe).backgroundImage; probe.remove(); return value
  })
  expect(palette.texture).toBe(expectedTexture)
  await openSettings(page)
  const control = page.getByRole('group', { name: 'Modo de apariencia' }).getByRole('button', { name: 'Claro', exact: true })
  await expect(control).toBeEnabled()
  await control.click()
  await expect(control).toBeEnabled()
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hola, Denis ¿Qué necesitas?')
  await page.evaluate(() => document.fonts.ready)
  expect(await snapshot()).toEqual(dark)
  // A second check toggles the attribute on the same mounted canvas, without navigation.
  const mounted = await hero.locator('canvas').last().elementHandle()
  const boxes = () => page.locator('body').evaluate(body => Array.from(body.querySelectorAll('*')).filter(node => node.getClientRects().length).map(node => {
    const box = node.getBoundingClientRect(); return [node.tagName, box.x, box.y, box.width, box.height]
  }))
  const lightBoxes = await boxes()
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await expect.poll(() => page.evaluate(() => (window as any).__zColor)).toBe('#e6eaf0')
  expect(await hero.locator('canvas').last().evaluate((node, old) => node === old, mounted)).toBe(true)
  expect(await snapshot()).toEqual(dark)
  expect(await boxes()).toEqual(lightBoxes)
  await canvas?.dispose(); await mounted?.dispose()
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
})

test('Sistema sigue el dispositivo en vivo y Oscuro no lo sigue; nombres largos no desbordan', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await themeProfile(page, 'system', 'Alejandromagnificamente Largo')
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await openSettings(page)
  const control = page.getByRole('group', { name: 'Modo de apariencia' }).getByRole('button', { name: 'Oscuro', exact: true })
  await expect(control).toBeEnabled(); await control.click(); await expect(control).toBeEnabled()
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.reload()
  await expect(control).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => localStorage.getItem('nexo.theme'))).toBe('dark')
})

test('el documento conserva sus colores al cambiar de tema y el lienzo oscuro pasa axe', async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await themeProfile(page, 'dark')
  const mission = await createMission(request, 'Preparar una comparación interactiva e2e del equipo')
  await waitForState(request, mission.id, 'completed')
  const article = await openMission(page, mission)
  await article.getByRole('button', { name: 'Abrir informe', exact: true }).click()
  const content = page.locator('.nx-generated')
  await expect(content).toHaveCSS('padding', '22px')
  await expect(content).toHaveCSS('border-radius', '6px')
  await expect(content.getByRole('region', { name: 'Comparación interactiva' })).toBeVisible()
  await expect(content.getByRole('searchbox', { name: 'Buscar en la comparación' })).toBeVisible()
  const colors = () => content.evaluate(node => {
    const css = getComputedStyle(node), table = getComputedStyle(node.querySelector('section')!)
    return [css.backgroundColor, css.color, css.colorScheme, table.color, table.borderColor]
  })
  const dark = await colors()
  expect(dark.slice(0, 3)).toEqual(['rgb(255, 255, 255)', 'rgb(20, 20, 20)', 'light'])
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
  expect(await colors()).toEqual(dark)
})

test('la vista HTML ejecuta su interacción sin perder colores ni acceder al documento padre', async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await themeProfile(page, 'dark')
  const mission = await createMission(request, 'Prepara una web con interacción html e2e')
  await waitForState(request, mission.id, 'completed')
  const article = await openMission(page, mission)
  await article.getByRole('button', { name: 'Abrir vista previa', exact: true }).click()
  const frame = page.frameLocator('iframe.nx-web-frame').first()
  await expect(frame.getByRole('status')).toHaveText('0 tareas')
  const sizes = page.getByRole('group', { name: 'Tamaño de la vista previa' })
  await sizes.getByRole('button', { name: 'Móvil' }).click()
  await expect(sizes.getByRole('button', { name: 'Móvil' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('iframe.nx-web-frame').first()).toHaveCSS('max-width', (page.viewportSize()?.width ?? 0) <= 600 ? '100%' : '390px')
  await sizes.getByRole('button', { name: 'Escritorio' }).click()
  await expect(page.locator('iframe.nx-web-frame').first()).not.toHaveCSS('max-width', '390px')
  await frame.getByRole('button', { name: 'Añadir tarea' }).click()
  await expect(frame.getByRole('status')).toHaveText('1 tareas')
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
  await frame.getByRole('button', { name: 'Añadir tarea' }).click()
  await expect(frame.getByRole('status')).toHaveText('2 tareas')
  await expect(frame.locator('body')).toHaveCSS('background-color', 'rgb(244, 241, 233)')
  expect(await frame.locator('body').evaluate(() => { try { return !!parent.document.body } catch { return false } })).toBe(false)
})
