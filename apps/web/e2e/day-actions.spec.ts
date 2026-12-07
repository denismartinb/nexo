import { expect, test } from '@playwright/test'

test('Tu día aprueba con la versión vigente y actualiza una decisión que cambió', async ({ page }) => {
  const id = '1'.repeat(64)
  const goal = 'Revisar el resumen del mes'
  const node = { id: 'review', title: 'Revisar el resumen', instruction: 'Contrasta las cifras del borrador.', tool: 'review', risks: [], dependsOn: [] }
  let version = 1
  let approved = false
  const snapshot = () => ({
    id, goal, state: approved ? 'queued' : 'waiting',
    plan: [{ version, reason: 'Un resumen para revisar', nodes: [node] }],
    steps: {}, chat: [], events: [], decisions: approved ? [] : [{ id: id + '.review', stepId: 'review', version }],
  })
  await page.route('**/v1/day', route => route.fulfill({ json: { missions: [snapshot()], pending: approved ? 0 : 1, working: 0 } }))
  await page.route('**/v1/timeline', route => route.fulfill({ json: { missions: [snapshot()], nextCursor: null } }))
  await page.route('**/v1/decisions/' + id + '.review/resolve', route => {
    expect(route.request().method()).toBe('POST')
    expect(route.request().postDataJSON()).toEqual({ choice: 'approve', version })
    if (version === 1) {
      version++
      return route.fulfill({ status: 409, json: { error: 'Detalle del conflicto que no debe aparecer.' } })
    }
    approved = true
    return route.fulfill({ json: snapshot() })
  })
  await page.goto('/')
  const day = page.getByRole('region', { name: 'Tu día' })
  const approve = day.getByRole('button', { name: 'Aprobar', exact: true })
  await approve.click()
  await expect(page.getByRole('alert')).toContainText('La solicitud ha cambiado.')
  await expect(page.getByText('Detalle del conflicto que no debe aparecer.')).toHaveCount(0)
  await approve.click()
  await expect(approve).toHaveCount(0)
  await expect(day.getByText(goal, { exact: true }).filter({ visible: true })).toBeVisible()
  await expect(page).toHaveURL('/')
})
