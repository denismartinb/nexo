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

test('Tu día permite responder en el mosaico sin perder el borrador si cambia la pregunta', async ({ page }) => {
  const id = '2'.repeat(64)
  const goal = 'Comparar alternativas para la cena'
  const decisionId = id + '.ask'
  let version = 1
  let answered = false
  const question = () => version === 1 ? '¿Para cuántas personas?' : '¿Para cuántas personas y con qué presupuesto?'
  const snapshot = () => ({
    id, goal, state: answered ? 'running' : 'waiting', plan: [], steps: {}, chat: [], events: [],
    decisions: answered ? [] : [{ id: decisionId, stepId: 'ask', version, question: question() }],
  })
  await page.route('**/v1/day', route => route.fulfill({ json: { missions: [snapshot()], pending: answered ? 0 : 1, working: answered ? 1 : 0 } }))
  await page.route('**/v1/timeline', route => route.fulfill({ json: { missions: [snapshot()], nextCursor: null } }))
  const text = 'Somos dos, hasta 50 euros'
  await page.route('**/v1/missions/' + id + '/chat', route => {
    expect(route.request().method()).toBe('POST')
    expect(route.request().postDataJSON()).toEqual({ text, answer: { id: decisionId, version } })
    if (version === 1) {
      version++
      return route.fulfill({ status: 409, json: { error: 'No mostrar este detalle técnico.' } })
    }
    answered = true
    return route.fulfill({ json: snapshot() })
  })
  await page.goto('/')
  const day = page.getByRole('region', { name: 'Tu día' })
  const reply = day.getByRole('button', { name: 'Responder', exact: true })
  await expect(day.getByRole('button', { name: 'Aprobar', exact: true })).toHaveCount(0)
  await reply.click()
  const dialog = page.getByRole('dialog', { name: 'Responder a Nexo' })
  const draft = dialog.getByRole('textbox', { name: question() })
  await expect(draft).toBeFocused()
  await draft.fill(text)
  await dialog.getByRole('button', { name: 'Enviar respuesta' }).click()
  await expect(dialog.getByRole('status')).toContainText('La solicitud ha cambiado.')
  await expect(page.getByText('No mostrar este detalle técnico.')).toHaveCount(0)
  await expect(dialog.getByRole('textbox', { name: question() })).toHaveValue(text)
  await dialog.getByRole('button', { name: 'Enviar respuesta' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(reply).toHaveCount(0)
  await expect(day.getByText(goal, { exact: true }).filter({ visible: true })).toBeVisible()
  await expect(page).toHaveURL('/')
})
