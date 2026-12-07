import { test, expect } from '@playwright/test'
import { createMission, waitForState } from './helpers'
import { test as f1 } from './f1-fixture'

f1('una misión terminada conserva el control de FULL hasta que el usuario lo cierra', async ({ api, page }) => {
  const mission = api.seed('Inicio de sesión verificado')
  const url = 'https://example.com/secure', path = '/v1/missions/' + mission.id + '/browser/'
  const frame = { revision: 1, frameSequence: 1, phase: 'agent', width: 960, height: 600, title: 'Zona segura', url,
    jpeg: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9r8AAAAASUVORK5CYII=' }
  const manual = { ...frame, revision: 2, phase: 'manual' }
  await page.route('**/v1/missions/' + mission.id, route => route.fulfill({ json: { ...mission, browserUrl: url } }))
  await page.route('**/v1/browser/' + mission.id + '/frames', route => route.fulfill({
    contentType: 'text/event-stream', body: 'event: frame\ndata: ' + JSON.stringify(frame) + '\n\n',
  }))
  await page.route('**' + path + 'takeover', route => route.fulfill({ json: manual }))
  let disconnect!: () => Promise<void>
  await page.routeWebSocket('**' + path + 'socket', socket => {
    disconnect = () => socket.close()
    socket.onMessage(() => socket.send(JSON.stringify({ frame: manual })))
  })
  const controls: object[] = []
  await page.route('**' + path + 'control', route => {
    const data = route.request().postDataJSON()
    controls.push(data)
    return route.fulfill({ json: data.kind === 'navigate' ? { ...manual, revision: 3, url: data.url }
      : { ...manual, revision: 4, phase: 'finished' } })
  })
  await page.goto('/chat?m=' + mission.id)
  await page.getByRole('button', { name: 'Abrir captura y tomar el control' }).click()
  const canvas = page.getByRole('region', { name: 'Navegador de la misión' })
  await expect(canvas.getByLabel('Escribir en el navegador')).toBeEnabled()
  await disconnect()
  await expect(canvas.getByLabel('Escribir en el navegador')).toBeDisabled()
  await expect(canvas.getByRole('alert')).toHaveCount(0)
  await expect(canvas.getByLabel('Escribir en el navegador')).toBeEnabled()
  const next = 'https://example.com/otra'
  await canvas.getByLabel('Dirección HTTPS').fill(next)
  await canvas.getByRole('button', { name: 'Abrir dirección' }).click()
  await expect(canvas.getByText('Zona segura · ' + next)).toBeVisible()
  await canvas.getByRole('button', { name: 'Cerrar navegador' }).click()
  await expect(canvas.getByLabel('Escribir en el navegador')).toHaveCount(0)
  await expect(canvas.getByRole('button', { name: 'Cerrar navegador' })).toHaveCount(0)
  expect(controls).toEqual([{ revision: 2, kind: 'navigate', url: next }, { revision: 3, kind: 'close' }])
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
    const received = JSON.parse(message.toString())
    if (received.input.event === 'click') {
      expect(received).toEqual({ revision: 2, input: { event: 'click', x: 80, y: 60 } })
      socket.send(JSON.stringify({ frame: manual }))
      return
    }
    messages.push(received)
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
  const screenshot = camera.locator('img')
  await screenshot.evaluate(image => {
    image.style.width = '240px'
    image.style.height = '150px'
  })
  await screenshot.click({ position: { x: 20, y: 15 } })
  await camera.press('a')
  await expect(page.getByRole('heading', { name: 'Aprobación · acción externa' })).toBeVisible()
  await expect(page.getByText('Pagar 20 EUR', { exact: false })).toBeVisible()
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
  await page.route('**' + path + 'release', route => {
    expect(route.request().postDataJSON()).toEqual({ revision: 2 })
    return route.fulfill({ json: { ...pending, frameSequence: 3 } })
  })
  await page.routeWebSocket('**' + path + 'socket', socket => socket.onMessage(message => {
    inputs.push(JSON.parse(message.toString()))
    socket.send(JSON.stringify({ frame: manual }))
  }))
  await page.route('**' + path + 'control', route => {
    decisions.push(route.request().postDataJSON())
    return route.fulfill({ json: { ...pending, revision: 3, frameSequence: 3, phase: 'agent', approval: undefined, sessionApproval: url } })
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
  await sheet.getByRole('button', { name: 'Devolver el control' }).click()
  await expect(keyboard).toHaveCount(0)
  await expect(sheet.getByRole('heading', { name: 'Aprobación · acción externa' })).toBeVisible()
  await sheet.getByRole('button', { name: 'Aprobar todo' }).click()
  await expect(sheet.getByRole('heading', { name: 'Aprobación · acción externa' })).toHaveCount(0)
  await expect(sheet.getByRole('button', { name: 'Revocar autorización' })).toBeVisible()
  expect(decisions).toEqual([{ kind: 'decision', id, choice: 'approve_all', revision: 2 }])
})

for (const mode of ['legacy', 'sso', 'expired', 'late']) test('una solicitud FULL legacy muestra la tarjeta segura en el chat' +
  (mode === 'expired' ? ' y explica que la página caducó' : mode === 'late' ? ' y actualiza el resultado tardío'
    : mode === 'sso' ? ' con el destinatario SSO' : ''), async ({ page, request }) => {
  const mission = await createMission(request, 'Tarjeta de llavero legacy con bloqueo ' + crypto.randomUUID())
  await waitForState(request, mission.id, 'waiting')
  const detail = await (await request.get('/v1/missions/' + mission.id)).json()
  const sso = mode !== 'legacy'
  const id = crypto.randomUUID(), origin = sso ? 'https://www.endesaclientes.com' : 'https://example.com'
  const recipientOrigin = sso ? 'https://accounts.enel.com' : undefined
  await page.route('**/v1/missions/' + mission.id, route => route.fulfill({ json: { ...detail, browserUrl: origin } }))
  let recovered = false, confirmed = false
  const receiptId = crypto.randomUUID()
  const checking = 'El sitio recibió el envío. Sigo comprobando el acceso.'
  const success = 'El sitio respondió y ya no muestra el formulario.'
  await page.route('**/v1/browser/' + mission.id + '/frames', route => route.fulfill({
    contentType: 'text/event-stream',
    body: 'event: frame\ndata: ' + JSON.stringify(recovered ? { revision: confirmed ? 2 : 1, frameSequence: 2, phase: 'agent',
      title: 'Inicio', url: origin, ...(mode === 'late' ? { credentialResult: { id: receiptId, summary: confirmed ? success : checking } } : {}) }
      : { revision: 2, frameSequence: 1, phase: 'manual',
      title: 'Login', url: origin, credential: { id, origin, recipientOrigin } }) + '\n\n',
  }))
  let release!: () => void
  const processing = new Promise<void>(resolve => { release = resolve })
  await page.route('**/v1/missions/' + mission.id + '/browser/credentials/' + id, async route => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({ kind: 'new', password: 'sso-ficticio',
        destination: { origin, recipientOrigin } })
      await processing
      if (mode === 'expired') await route.fulfill({ status: 410, json: { error: 'La página caducó.' } })
      else {
        recovered = true
        await route.fulfill({ json: { recovered, summary: mode === 'late' ? checking : success,
          ...(mode === 'late' ? { credentialResultId: receiptId } : {}) } })
      }
    } else await route.fulfill({ json: { entries: [] } })
  })
  await page.goto('/chat?m=' + mission.id)
  const card = page.getByRole('region', { name: 'Solicitud segura de credencial' })
  await expect(card.getByText(origin, { exact: true })).toBeVisible()
  if (recipientOrigin) await expect(card.getByText('Se enviarán a ' + recipientOrigin)).toBeVisible()
  await expect(card.getByLabel('Contraseña')).toHaveAttribute('type', 'password')
  await expect(card.getByRole('button', { name: 'Autorizar y enviar' })).toBeVisible()
  if (recipientOrigin) {
    await card.getByLabel('Contraseña').fill('sso-ficticio')
    await card.getByRole('button', { name: 'Autorizar y enviar' }).click()
    try {
      await expect(card.getByRole('status')).toHaveText('Procesando la solicitud…')
      await expect(card.getByRole('button', { name: 'Autorizar y enviar' })).toBeDisabled()
    } finally { release() }
    if (mode === 'expired') {
      await expect(card.getByRole('alert')).toHaveText('La página caducó. Vuelve a abrirla para iniciar sesión.')
      await expect(card.getByRole('button', { name: 'Autorizar y enviar' })).toHaveCount(0)
    } else {
      await expect(card).toHaveCount(0)
      if (mode === 'late') {
        await expect(page.getByText(checking, { exact: true })).toBeVisible()
        confirmed = true
      }
      await expect(page.getByText(success, { exact: true })).toBeVisible()
      if (mode === 'late') await expect(page.getByText(checking, { exact: true })).toHaveCount(0)
    }
  }
})
