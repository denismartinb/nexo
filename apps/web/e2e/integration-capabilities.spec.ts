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
    expect(route.request().postDataJSON()).toEqual({ text: 'Cada viernes a las 09:00, resume las novedades' })
    expect(route.request().headers()['idempotency-key']).toHaveLength(36)
    return route.fulfill({ status: 202, json: mission })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Crear rutina' }).click()
  await page.getByLabel('Qué hacer').fill('resume las novedades')
  await page.getByRole('button', { name: 'Semanal' }).click()
  await page.getByRole('button', { name: 'viernes', exact: true }).click()
  await page.getByRole('button', { name: 'Guardar rutina' }).click()
  await expect(page).toHaveURL(new RegExp('/chat\\?m=' + mission.id))
})

test('F2 y F5: Ajustes usa Google y pide confirmación para borrar', async ({ page }) => {
  let connected = false
  await page.route('**/v1/connections', route => route.fulfill({ json: { connections: [
    { provider: 'gmail', displayName: 'Gmail', configured: true, status: connected ? 'connected' : 'disconnected' },
  ] } }))
  await page.route('**/v1/connections/gmail/start', route => route.fulfill({ json: {
    mode: 'double', authUrl: '/v1/connections/gmail/callback?code=double-gmail&state=example',
  } }))
  await page.route('**/v1/connections/gmail/callback?*', route => {
    connected = true
    return route.fulfill({ status: 302, headers: { location: '/chat?ajustes=1' } })
  })
  await page.route('**/v1/me/account-status', route => route.fulfill({ json: { deleting: false } }))
  await page.route('**/v1/me/delete', route => {
    expect(route.request().postDataJSON()).toEqual({ confirm: 'BORRAR' })
    return route.fulfill({ json: { deleted: true } })
  })
  await page.goto('/chat?ajustes=1')
  const callback = page.waitForRequest('**/v1/connections/gmail/callback?*')
  await page.getByRole('button', { name: 'Conectar con Google', exact: true }).click()
  await callback
  await expect(page.getByText('Conectado', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Borrar mi cuenta' }).click()
  await expect(page.getByRole('button', { name: 'Eliminar definitivamente' })).toBeDisabled()
  await page.getByRole('textbox', { name: /Escribe BORRAR/ }).fill('BORRAR')
  await page.getByRole('button', { name: 'Eliminar definitivamente' }).click()
  await expect(page.getByText('Tu cuenta se ha borrado.')).toBeVisible()
})

test('Google sin configurar muestra disponibilidad sin ofrecer un botón', async ({ page }) => {
  await page.route('**/v1/connections', route => route.fulfill({ json: { connections: [
    { provider: 'gmail', displayName: 'Gmail', description: 'Correo de Google', configured: false, status: 'disconnected',
      grantedScopes: [], permissions: { read: [], approvalRequired: [] } },
  ] } }))
  await page.goto('/chat?ajustes=1')
  await expect(page.getByText('Disponible pronto', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Conectar con Google', exact: true })).toHaveCount(0)
})
