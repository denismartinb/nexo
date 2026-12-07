import { expect, test } from '@playwright/test'
import { createMission, openMission, waitForState } from './helpers'

for (const viewport of [
  { width: 320, height: 568 },
  { width: 393, height: 852 },
  { width: 844, height: 390 },
  { width: 1440, height: 900 },
]) {
  test.describe(`miniapp a pantalla completa ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport })
    test('llena el viewport, conserva la interacción aislada y vuelve al lienzo', async ({ page, request }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const mission = await createMission(request, 'Prepara una web con interacción html e2e')
      await waitForState(request, mission.id, 'completed')
      const article = await openMission(page, mission)
      await article.getByRole('button', { name: 'Abrir vista previa', exact: true }).click()
      const open = page.getByRole('button', { name: 'Abrir en pantalla completa', exact: true })
      await open.click()
      const dialog = page.getByRole('dialog', { name: 'Vista previa web', exact: true })
      const frame = dialog.locator('iframe')
      await expect(dialog).toBeVisible()
      await expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
      await expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer')
      const rect = (await dialog.boundingBox())!, content = (await frame.boundingBox())!
      expect(rect.x).toBeCloseTo(0)
      expect(rect.y).toBeCloseTo(0)
      expect(rect.width).toBeCloseTo(viewport.width)
      expect(rect.height).toBeCloseTo(viewport.height)
      expect(content.x).toBeCloseTo(0)
      expect(content.width).toBeCloseTo(viewport.width)
      expect(content.height).toBeGreaterThan(viewport.height - 100)
      expect(content.y + content.height).toBeLessThanOrEqual(viewport.height + 1)
      expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight)).toBe(true)
      const app = frame.contentFrame()
      await expect(app.getByRole('status')).toHaveText('0 tareas')
      await app.getByRole('button', { name: 'Añadir tarea' }).click()
      await expect(app.getByRole('status')).toHaveText('1 tareas')
      expect(await app.locator('body').evaluate(() => {
        try { return !!parent.document.body } catch { return false }
      })).toBe(false)
      // Los eventos de teclado del iframe aislado no se propagan al visor.
      await dialog.getByRole('button', { name: 'Cerrar vista previa', exact: true }).focus()
      await page.keyboard.press('Escape')
      await expect(dialog).not.toBeVisible()
      await expect(open).toBeFocused()
      await open.click()
      await dialog.getByRole('button', { name: 'Cerrar vista previa', exact: true }).click()
      await expect(dialog).not.toBeVisible()
      await expect(open).toBeFocused()
    })
  })
}
