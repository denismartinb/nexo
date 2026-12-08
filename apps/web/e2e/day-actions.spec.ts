import { expect, test } from '@playwright/test'

test('el borrador del informe se muestra antes de la aprobación', async ({ page }) => {
  const id = '7'.repeat(64)
  const goal = 'Prepara un informe privado sobre las ventajas del teletrabajo.'
  const draft = '### Borrador para tu revisión\n\n## Ventajas del teletrabajo\n\nLa flexibilidad reduce los desplazamientos.'
  await page.route('**/v1/missions/' + id, route => route.fulfill({ json: {
    id, goal, state: 'waiting',
    plan: [{ version: 1, reason: 'Revisar el borrador', nodes: [
      { id: 'approve-draft', title: 'Preparar la versión final', instruction: 'Revisa el borrador.', tool: 'authorize', risks: [], dependsOn: [] },
    ] }],
    steps: { 'approve-draft': { state: 'waiting' } }, events: [],
    decisions: [{ id: id + '.approve-draft', stepId: 'approve-draft', version: 1, chatIndex: 2 }],
    chat: [{ role: 'user', text: goal }, { role: 'assistant', text: draft }],
  } }))
  await page.goto('/chat?m=' + id)
  const review = page.getByText('Borrador para tu revisión', { exact: true })
  const approval = page.getByRole('button', { name: 'Aprobar', exact: true })
  await expect(review).toBeVisible()
  await expect(approval).toBeEnabled()
  expect((await review.boundingBox())!.y).toBeLessThan((await approval.boundingBox())!.y)
})

test('el acuse identifica el paso aprobado y no se muestra junto a otro OK pendiente', async ({ page }) => {
  const id = '9'.repeat(64)
  const node = (id: string, title: string) => ({ id, title, instruction: title, tool: 'draft', risks: ['personal_data'], dependsOn: [] })
  let approved = false
  let submits = 0
  const snapshot = () => ({
    id, goal: 'Prepara el resumen fiscal', state: approved ? 'queued' : 'waiting',
    plan: [{ version: 1, reason: 'Preparar un borrador interno', nodes: [node('context', 'Revisar el contexto'), node('draft', 'Redactar el borrador')] }],
    steps: { context: { state: 'done' }, draft: { state: approved ? 'queued' : 'waiting' } },
    chat: [], events: [], decisions: [
      { id: id + '.context', stepId: 'context', version: 1, choice: 'approve' },
      { id: id + '.draft', stepId: 'draft', version: 1, ...(approved ? { choice: 'approve' } : {}) },
    ],
  })
  await page.route('**/v1/missions/' + id, route => route.fulfill({ json: snapshot() }))
  await page.route('**/v1/decisions/' + id + '.draft/resolve', route => {
    expect(route.request().postDataJSON()).toEqual({ choice: 'approve', version: 1 })
    if (++submits === 1) return route.fulfill({ status: 423, json: { error: 'La misión sigue actualizándose.' } })
    approved = true
    return route.fulfill({ json: snapshot() })
  })
  await page.goto('/chat?m=' + id)
  const approve = page.getByRole('button', { name: 'Aprobar', exact: true })
  await expect(approve).toBeVisible()
  await expect(page.getByText(/Aprobación registrada/)).toHaveCount(0)
  await approve.click()
  await expect(approve).toHaveCount(0)
  expect(submits).toBe(2)
  await expect(page.getByText('✓ Aprobación registrada: Redactar el borrador.')).toBeVisible()
})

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
