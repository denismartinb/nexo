import { expect, test } from '@playwright/test'
import { createMission } from './helpers'

test('F1: pausa y reanuda únicamente una misión del runner', async ({ page }) => {
  const id = 'b'.repeat(64)
  let state = 'running'
  const mission = () => ({ id, launchSeq: 1, goal: 'Encargo de F1', state, events: [], createdAt: 1 })
  await page.route('**/v1/missions/' + id, route => route.fulfill({ json: mission() }))
  await page.route('**/v1/missions/' + id + '/control', route => {
    const body = route.request().postDataJSON()
    expect(body).toEqual({ action: state === 'running' ? 'pause' : 'resume' })
    state = body.action === 'pause' ? 'paused' : 'queued'
    return route.fulfill({ json: mission() })
  })
  await page.goto('/chat?m=' + id)
  await page.getByRole('button', { name: 'Pausar misión' }).click()
  await page.getByRole('button', { name: 'Reanudar misión' }).click()
  await expect(page.getByRole('button', { name: 'Pausar misión' })).toBeVisible()
})

test('F2: envía el texto de una rutina desde el compositor', async ({ page, request }) => {
  const mission = await createMission(request, 'Rutina de prueba')
  await page.route('**/v1/routines', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: [] })
    expect(route.request().postDataJSON()).toEqual({ text: 'Recuérdame cada viernes a las 09:00, resume las novedades' })
    expect(route.request().headers()['idempotency-key']).toHaveLength(36)
    return route.fulfill({ status: 202, json: mission })
  })
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Pide lo que quieras' }).fill('Recuérdame cada viernes a las 09:00, resume las novedades')
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  await expect(page).toHaveURL(new RegExp('/chat\\?m=' + mission.id))
})

test('F2: crea y edita una rutina de horario desde Tu día', async ({ page }) => {
  const instruction = 'Revisar los pedidos de la tienda'
  let rule = { id: 'scheduled-routine', active: true, nextAt: 1796634000000, title: instruction, instruction,
    timezone: 'Europe/Madrid', trigger: { kind: 'cron', expression: '0 9 * * 1' }, humanSchedule: 'Todos los lunes a las 9:00 (Madrid)' }
  let created = false
  await page.route('**/v1/routines', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: created ? [rule] : [] })
    expect(route.request().postDataJSON()).toEqual({ title: instruction, instruction, trigger: rule.trigger })
    created = true
    return route.fulfill({ status: 201, json: rule })
  })
  await page.route('**/v1/routines/' + rule.id, route => {
    expect(route.request().method()).toBe('PATCH')
    expect(route.request().postDataJSON()).toEqual({ title: instruction, instruction, timezone: rule.timezone,
      trigger: { kind: 'cron', expression: '30 10 * * 1' } })
    rule = { ...rule, trigger: { kind: 'cron', expression: '30 10 * * 1' }, humanSchedule: 'Todos los lunes a las 10:30 (Madrid)' }
    return route.fulfill({ json: rule })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Crear rutina' }).click()
  await page.getByLabel('Qué hacer').fill(instruction)
  await page.getByLabel('Cuándo').selectOption('lunes')
  await page.getByRole('button', { name: 'Guardar rutina' }).click()
  const confirmation = page.getByRole('region', { name: 'Rutina guardada' })
  await expect(confirmation).toContainText('Todos los lunes a las 9:00 (Madrid)')
  await confirmation.getByRole('button', { name: 'Editar rutina' }).click()
  await page.getByLabel('A qué hora').fill('10:30')
  await page.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(confirmation).toContainText('Todos los lunes a las 10:30 (Madrid)')
  await expect(page).toHaveURL('/')
})

test('F2: Ajustes IAP permite borrar datos de Nexo sin ofrecer exportación', async ({ page }) => {
  await page.route('**/v1/health', route => route.fulfill({ json: { service: 'nexo', ownerAccess: true, canEraseIapData: true } }))
  await page.route('**/v1/me/delete', route => {
    expect(route.request().method()).toBe('POST')
    expect(route.request().postDataJSON()).toEqual({ confirm: 'BORRAR' })
    return route.fulfill({ json: { deleted: true } })
  })
  await page.goto('/chat?ajustes=1')
  await page.getByRole('button', { name: 'Borrar mis datos de Nexo' }).click()
  await expect(page.getByRole('link', { name: 'Exportar mis datos' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toHaveCount(0)
  await expect(page.getByText('Esto no borra tu cuenta de Google.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Eliminar definitivamente' })).toBeDisabled()
  await page.getByRole('textbox', { name: /Escribe BORRAR/ }).fill('BORRAR')
  const response = page.waitForResponse('**/v1/me/delete')
  await page.getByRole('button', { name: 'Eliminar definitivamente' }).click()
  expect((await response).ok()).toBe(true)
  await expect(page).toHaveURL('/')
})

test('F2 y F5: Ajustes usa Google y pide confirmación para borrar', async ({ page }) => {
  let connected = false
  await page.route('**/v1/health', route => route.fulfill({ json: { service: 'nexo', ownerAccess: true, identity: true } }))
  await page.route('**/v1/me', route => route.fulfill({ json: { name: 'Ana', onboarded: true } }))
  await page.route('**/v1/connections', route => route.fulfill({ json: { connections: [
    { provider: 'gmail', displayName: 'Gmail', description: 'Correo de Google', configured: true, mode: 'double',
      status: connected ? 'connected' : 'disconnected', grantedScopes: [], permissions: { read: [], approvalRequired: [] } },
  ] } }))
  await page.route('**/v1/connections/gmail/start', route => route.fulfill({ json: {
    mode: 'double', authUrl: '/v1/connections/gmail/callback?code=double-gmail&state=example',
  } }))
  await page.route('**/v1/connections/gmail/callback?*', route => {
    connected = true
    return route.fulfill({ status: 302, headers: { location: '/chat?ajustes=1&conexion=gmail&estado=conectado' } })
  })
  await page.route('**/v1/me/delete', route => {
    expect(route.request().postDataJSON()).toEqual({ confirm: 'BORRAR' })
    return route.fulfill({ json: { deleted: true } })
  })
  await page.goto('/chat?ajustes=1')
  const gmail = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Gmail', exact: true }) })
  await gmail.getByRole('button', { name: 'Conectar', exact: true }).click()
  await expect(page.getByText('Conexión actualizada correctamente.')).toBeVisible()
  await expect(gmail.getByRole('button', { name: 'Desconectar', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible()
  await page.getByRole('button', { name: 'Borrar mi cuenta' }).click()
  await expect(page.getByRole('button', { name: 'Eliminar definitivamente' })).toBeDisabled()
  await page.getByRole('textbox', { name: /Escribe BORRAR/ }).fill('BORRAR')
  await page.getByRole('button', { name: 'Eliminar definitivamente' }).click()
  await expect(page).toHaveURL('/')
})
