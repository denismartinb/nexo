import { test, expect } from '@playwright/test'
import { createMission, waitForState } from './helpers'

test('Ver en grande abre el navegador de esa misión y permite volver al hilo', async ({ page, request }) => {
  const mission = await createMission(request, 'Visor dedicado con bloqueo ' + crypto.randomUUID())
  await waitForState(request, mission.id, 'waiting')
  const detail = await (await request.get('/v1/missions/' + mission.id)).json()
  const url = 'https://example.com/private/path?fixture=preview'
  await page.route('**/v1/missions/' + mission.id, route => route.fulfill({ json: { ...detail, browserUrl: url } }))
  await page.route('**/v1/browser/' + mission.id + '/frames', route => route.fulfill({
    contentType: 'text/event-stream', body: 'event: frame\ndata: ' + JSON.stringify({
      revision: 7, frameSequence: 2, width: 960, height: 600, title: 'Tienda de prueba', url,
      phase: 'agent',
    }) + '\n\n',
  }))
  await page.goto('/chat?m=' + mission.id)
  await page.getByRole('link', { name: 'Ver en grande' }).click()
  await expect(page).toHaveURL('/m/' + mission.id + '/navegador')
  const viewer = page.getByRole('region', { name: 'Navegador de la misión' })
  await expect(viewer.getByText('Tienda de prueba · example.com')).toBeVisible()
  await expect(viewer.getByRole('status')).toHaveText('Visitando Tienda de prueba')
  await expect(viewer.getByText('private/path', { exact: false })).toHaveCount(0)
  await page.getByRole('button', { name: 'Volver a la conversación' }).click()
  await expect(page).toHaveURL('/chat?m=' + mission.id)
})

test('el visor abre el canal manual y muestra la aprobación sin reenviar texto después', async ({ page, request }) => {
  const mission = await createMission(request, 'Control manual del navegador con bloqueo ' + crypto.randomUUID())
  await waitForState(request, mission.id, 'waiting')
  const path = '/v1/missions/' + mission.id + '/browser/'
  const base = { revision: 1, frameSequence: 1, width: 960, height: 600, title: 'Tienda de prueba', url: 'https://example.com/' }
  const mock = { ...base, phase: 'agent', jpeg: Buffer.from('test').toString('base64') }
  const manual = { ...mock, revision: 2, phase: 'manual', reason: 'Inicia sesión en la tienda.' }
  const messages: object[] = []
  await page.route('**/v1/browser/' + mission.id + '/frames', route => route.fulfill({
    contentType: 'text/event-stream',
    body: 'event: frame\ndata: ' + JSON.stringify(mock) + '\n\n',
  }))
  await page.route('**' + path + 'takeover', route => route.fulfill({ json: manual }))
  await page.routeWebSocket('**' + path + 'socket', socket => socket.onMessage(message => {
    messages.push(JSON.parse(message.toString()))
    socket.send(JSON.stringify({ frame: { ...manual, revision: 3, phase: 'approval',
      approval: { id: 'test', target: 'https://example.com/pay', label: 'Pagar 20 EUR', fields: [] },
    } }))
  }))
  await page.goto('/chat?m=' + mission.id + '&lienzo=browser:' + mission.id)
  const takeover = page.getByRole('button', { name: 'Tomar el control' })
  await expect(takeover).toBeVisible()
  await takeover.click()
  await expect(page.getByRole('heading', { name: 'Necesito que inicies sesión' })).toBeVisible()
  const camera = page.getByRole('button', { name: 'Controlar navegador con ratón y teclado' })
  await expect(camera).toBeEnabled()
  await camera.press('a')
  await expect(page.getByRole('heading', { name: 'Aprobación · acción externa' })).toBeVisible()
  await expect(page.getByText('Pagar 20 EUR', { exact: false })).toBeVisible()
  await page.getByText('Pasos recientes', { exact: true }).click()
  const activity = page.getByRole('region', { name: 'Actividad del navegador' })
  await expect(activity.getByRole('listitem').filter({ hasText: 'Tienes el control' })).toBeVisible()
  await expect(camera).toHaveCount(0)
  expect(messages).toEqual([{ revision: 2, input: { event: 'text', text: 'a' } }])
})

test('el chat recibe la aprobación por el feed y la captura abre la hoja en control manual', async ({ page, request }) => {
  const mission = await createMission(request, 'Control manual y aprobación compartida con bloqueo ' + crypto.randomUUID())
  await waitForState(request, mission.id, 'waiting')
  const detail = await (await request.get('/v1/missions/' + mission.id)).json()
  const url = 'https://example.com/', path = '/v1/missions/' + mission.id + '/browser/'
  const id = crypto.randomUUID()
  const pending = { revision: 2, frameSequence: 1, width: 960, height: 600, title: 'Sitio de prueba', url,
    phase: 'approval', manualControl: false, jpeg: Buffer.from('test').toString('base64'),
    approval: { id, label: 'Abrir enlace', target: url, fields: [], canApproveAll: true } }
  const manual = { ...pending, manualControl: true, frameSequence: 2 }
  const decisions: object[] = [], inputs: object[] = []
  let releaseFeed!: () => void
  const feed = new Promise<void>(resolve => { releaseFeed = resolve })
  await page.route('**/v1/missions/' + mission.id, route => route.fulfill({ json: { ...detail, browserUrl: url } }))
  await page.route('**/v1/browser/' + mission.id + '/frames', async route => {
    await feed
    await route.fulfill({ contentType: 'text/event-stream', body: 'event: frame\ndata: ' + JSON.stringify(pending) + '\n\n' })
  })
  await page.route('**' + path + 'takeover', route => {
    expect(route.request().postDataJSON()).toEqual({ revision: 2 })
    return route.fulfill({ json: manual })
  })
  await page.routeWebSocket('**' + path + 'socket', socket => socket.onMessage(message => {
    inputs.push(JSON.parse(message.toString()))
    socket.send(JSON.stringify({ frame: manual }))
  }))
  await page.route('**' + path + 'control', route => {
    decisions.push(route.request().postDataJSON())
    return route.fulfill({ json: { ...manual, revision: 3, phase: 'manual', approval: undefined, sessionApproval: url } })
  })

  await page.goto('/chat?m=' + mission.id)
  const chat = page.getByRole('region', { name: 'Navegador', exact: true })
  await expect(chat).toBeVisible()
  await expect(chat.getByRole('button', { name: 'Aprobar', exact: true })).toHaveCount(0)
  releaseFeed()
  await expect(chat.getByRole('button', { name: 'Aprobar', exact: true })).toBeVisible()
  await expect(chat.getByRole('button', { name: 'Rechazar', exact: true })).toBeVisible()
  await expect(chat.getByRole('button', { name: 'Aprobar todo', exact: true })).toBeVisible()
  await chat.getByRole('button', { name: 'Abrir captura y tomar el control' }).click()
  const sheet = page.getByRole('region', { name: 'Navegador de la misión' })
  await expect(sheet.getByRole('heading', { name: 'Aprobación · acción externa' })).toBeVisible()
  const keyboard = sheet.getByLabel('Escribir en el navegador')
  await expect(keyboard).toBeEnabled()
  await keyboard.fill('a')
  await expect.poll(() => inputs).toEqual([{ revision: 2, input: { event: 'text', text: 'a' } }])
  await sheet.getByRole('button', { name: 'Aprobar todo' }).click()
  await expect(sheet.getByRole('heading', { name: 'Aprobación · acción externa' })).toHaveCount(0)
  await expect(sheet.getByRole('button', { name: 'Revocar autorización' })).toBeVisible()
  expect(decisions).toEqual([{ kind: 'decision', id, choice: 'approve_all', revision: 2 }])
})

test('una solicitud FULL legacy muestra la tarjeta segura en el chat', async ({ page, request }) => {
  const mission = await createMission(request, 'Tarjeta de llavero legacy con bloqueo ' + crypto.randomUUID())
  await waitForState(request, mission.id, 'waiting')
  const detail = await (await request.get('/v1/missions/' + mission.id)).json()
  const id = crypto.randomUUID(), origin = 'https://example.com'
  await page.route('**/v1/missions/' + mission.id, route => route.fulfill({ json: { ...detail, browserUrl: origin } }))
  await page.route('**/v1/browser/' + mission.id + '/frames', route => route.fulfill({
    contentType: 'text/event-stream',
    body: 'event: frame\ndata: ' + JSON.stringify({ revision: 2, frameSequence: 1, phase: 'manual',
      title: 'Login', url: origin, credential: { id, origin } }) + '\n\n',
  }))
  await page.route('**/v1/missions/' + mission.id + '/browser/credentials/' + id, route => route.fulfill({ json: { entries: [] } }))
  await page.goto('/chat?m=' + mission.id)
  const card = page.getByRole('region', { name: 'Solicitud segura de credencial' })
  await expect(card.getByText(origin, { exact: true })).toBeVisible()
  await expect(card.getByLabel('Contraseña')).toHaveAttribute('type', 'password')
  await expect(card.getByRole('button', { name: 'Autorizar y enviar' })).toBeVisible()
})
