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

test('F2: crea y edita una rutina de horario desde Tu día', async ({ page }, info) => {
  const instruction = 'Revisar los pedidos de la tienda'
  let rule = { id: 'scheduled-routine', active: true, nextAt: 1796634000000, title: instruction, instruction,
    timezone: 'Europe/Madrid', trigger: { kind: 'cron', expression: '0 9 * * 1' }, humanSchedule: 'Todos los lunes a las 9:00 (Madrid)' }
  let created = false
  await page.route('**/v1/automations', route => route.fulfill({ json: created ? [rule] : [] }))
  await page.route('**/v1/routines', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: created ? [rule] : [] })
    expect(route.request().postDataJSON()).toEqual({ title: instruction, instruction, trigger: rule.trigger })
    expect(route.request().headers()['idempotency-key']).toHaveLength(36)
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
  await page.route('**/v1/me/settings', route => route.fulfill({ json: { theme: 'dark' } }))
  await page.goto('/')
  if (info.project.name === 'desktop') {
    await page.getByRole('button', { name: 'En curso', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Crear rutina' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Rutinas', exact: true }).click()
  } else {
    await expect(page.getByRole('region', { name: 'En curso', exact: true }).getByRole('button', { name: 'Crear rutina' })).toHaveCount(0)
  }
  await page.getByRole('button', { name: 'Crear rutina' }).click()
  const create = page.getByRole('dialog', { name: 'Crear rutina', exact: true })
  if (info.project.name === 'mobile') {
    await expect(create.getByLabel('Qué hacer')).not.toBeFocused()
    const box = (await create.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    for (const input of await create.locator('input, select, textarea').all())
      expect(await input.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16)
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 350 })
      window.visualViewport!.dispatchEvent(new Event('resize'))
    })
    await expect.poll(async () => { const box = (await create.boundingBox())!; return box.y + box.height }).toBeLessThanOrEqual(350)
    await create.getByRole('button', { name: 'Guardar rutina' }).scrollIntoViewIfNeeded()
    await expect(create.getByRole('button', { name: 'Guardar rutina' })).toBeInViewport()
    await page.evaluate(() => {
      Reflect.deleteProperty(window.visualViewport!, 'height')
      window.visualViewport!.dispatchEvent(new Event('resize'))
    })
  }
  await create.getByLabel('Qué hacer').fill(instruction)
  await create.getByRole('group', { name: 'Frecuencia' }).getByRole('button', { name: 'Semanal', exact: true }).click()
  await create.getByRole('button', { name: 'lunes', exact: true }).click()
  await create.getByRole('button', { name: 'Guardar rutina' }).click()
  const toggle = page.getByRole('switch', { name: instruction, exact: true })
  const card = page.getByRole('article').filter({ has: toggle })
  const edit = card.getByRole('button', { name: 'Editar rutina: ' + instruction, exact: true })
  await expect(card).toHaveCount(1)
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  if (info.project.name === 'desktop') {
    await expect(page.getByRole('button', { name: 'Rutinas', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(card).toHaveCSS('background-image', 'none')
  }
  await expect(page.getByText(/Rutina guardada:/)).toHaveCount(0)
  await edit.click()
  await expect(page.getByText('Cada lunes a las 09:00 se ejecutará esta rutina.')).toBeVisible()
  await page.getByLabel('Hora', { exact: true }).fill('10')
  await page.getByLabel('Minutos').fill('30')
  await page.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(page.getByRole('dialog', { name: 'Editar rutina' })).toHaveCount(0)
  await edit.click()
  await expect(page.getByText('Cada lunes a las 10:30 se ejecutará esta rutina.')).toBeVisible()
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await expect(page).toHaveURL('/')
  await page.getByRole('textbox', { name: 'Pide lo que quieras' }).fill('Prepara un resumen de ventas')
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  await expect(page).toHaveURL(/\/chat\?m=/)
  await expect(page.getByText(/Rutina guardada:/)).toHaveCount(0)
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
  await gmail.getByRole('button', { name: 'Conectar con Google', exact: true }).click()
  await expect(page.getByText('Conexión actualizada correctamente.')).toBeVisible()
  await expect(gmail.getByRole('button', { name: 'Desconectar', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible()
  await page.getByRole('button', { name: 'Borrar mi cuenta' }).click()
  await expect(page.getByRole('button', { name: 'Eliminar definitivamente' })).toBeDisabled()
  await page.getByRole('textbox', { name: /Escribe BORRAR/ }).fill('BORRAR')
  await page.getByRole('button', { name: 'Eliminar definitivamente' }).click()
  await expect(page).toHaveURL('/')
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
