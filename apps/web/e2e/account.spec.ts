import { expect, test } from '@playwright/test'
import { createMission, openMission, waitForState } from './helpers'

test('Ajustes guarda y borra la memoria sin salir del lienzo', async ({ page }) => {
  let saved = ''
  await page.route('**/v1/me/preferences', route => {
    if (route.request().method() === 'PATCH') saved = route.request().postDataJSON().memory
    return route.fulfill({ json: { memory: saved } })
  })
  await page.goto('/chat?ajustes=1')
  const memory = page.getByRole('textbox', { name: 'Preferencias para encargos nuevos' })
  await memory.fill('Prefiero listas cortas.')
  await page.getByRole('button', { name: 'Guardar memoria' }).click()
  await expect(page.getByText('Preferencias guardadas.')).toBeVisible()
  await page.reload()
  await expect(memory).toHaveValue('Prefiero listas cortas.')
  await page.getByRole('button', { name: 'Borrar memoria' }).click()
  await expect(memory).toHaveValue('')
  await expect(page.getByRole('heading', { name: 'Reglas de aprobación' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Cerrar sesión' })).toHaveAttribute('href', '/?_gcp_iap_clear_login_cookie')
})

test('el primer uso se puede descartar en Chats', async ({ page }) => {
  await page.route('**/v1/day', route => route.fulfill({ json: { missions: [], working: 0, pending: 0 } }))
  await page.route('**/v1/timeline', route => route.fulfill({ json: { missions: [], nextCursor: null } }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Ver primeros pasos' }).click()
  const intro = page.getByRole('region', { name: 'Primeros pasos con Nexo' })
  await expect(intro.getByRole('listitem')).toHaveCount(3)
  await intro.getByRole('button', { name: 'Omitir primeros pasos' }).click()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Tus chats' })).toBeVisible()
  await expect(intro).toHaveCount(0)
})

test('una sesión caducada se explica en el hilo y no abre un modal', async ({ page, request }) => {
  const mission = await createMission(request, 'Comprueba el aviso de acceso')
  await waitForState(request, mission.id, 'completed')
  await openMission(page, mission)
  await page.route('**/v1/missions/' + mission.id + '/chat', route => route.fulfill({ status: 401, json: {} }))
  await page.getByRole('textbox').fill('Continúa')
  await page.getByRole('button', { name: 'Pedir' }).click()
  await expect(page.getByRole('main').getByText('Tu sesión ha caducado.', { exact: false })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Volver a iniciar sesión' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('textbox')).toHaveValue('Continúa')
})

test('la app tiene manifiesto e instala el worker al activar avisos desde una decisión', async ({ context, page, request }) => {
  const response = await request.get('/manifest.webmanifest')
  expect(await response.json()).toMatchObject({ display: 'standalone', icons: [{ src: '/nexo-z.svg' }] })
  await context.grantPermissions(['notifications'], { origin: 'http://127.0.0.1:8080' })
  await page.route('**/v1/notifications', route => route.fulfill({ json: {
    preferences: { attention: true, completed: false, failed: false, budget: false }, publicKey: 'AQID',
  } }))
  await page.route('**/v1/notifications/subscriptions', route => route.fulfill({ json: {} }))
  await page.addInitScript(() => {
    Object.defineProperty(Notification, 'permission', { get: () => 'default' })
    Notification.requestPermission = async () => 'granted'
    PushManager.prototype.subscribe = async () => ({
      toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/test', keys: { p256dh: 'test', auth: 'test' } }),
    }) as PushSubscription
  })
  const mission = await createMission(request, 'Decide antes de preparar el aviso')
  await waitForState(request, mission.id, 'waiting')
  await openMission(page, mission)
  await page.getByRole('button', { name: 'Activar avisos del navegador' }).click()
  await expect.poll(() => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration()
    return registration?.active?.scriptURL
  })).toMatch(/\/nexo-sw.js$/)
})
