import { test, expect } from '@playwright/test'
import { createMission, waitForState } from './helpers'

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
  await expect(camera).toHaveCount(0)
  expect(messages).toEqual([{ revision: 2, input: { event: 'text', text: 'a' } }])
})
