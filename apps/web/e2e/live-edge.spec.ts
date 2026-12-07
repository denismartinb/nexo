import { base, expect, test } from './f1-fixture'

for (const width of [320, 393]) test(`Pedir recibe el clic con dos misiones activas a ${width}px`, async ({ api, page }, testInfo) => {
  const first = api.seed('Preparar el viaje', 'running')
  const second = api.seed('Comparar las tarifas', 'running')
  for (const [mission, count, done] of [[first, 3, 1], [second, 4, 2]] as const) {
    api.emit(mission, { type: 'plan.updated', steps: Array.from({ length: count }, (_, index) => ({
      id: `paso-${index}`, title: `Paso ${index + 1}`, state: index < done ? 'done' : 'active',
    })) })
  }
  await page.setViewportSize({ width, height: 852 })
  await page.goto('/')
  const edge = page.getByRole('region', { name: 'Actividad de Nexo' })
  await expect(edge.getByRole('button')).toHaveCount(2)
  const composer = page.getByRole('form', { name: 'Nuevo encargo' })
  const input = composer.getByRole('textbox')
  const send = composer.getByRole('button', { name: 'Pedir', exact: true })
  const goal = 'Compara los vuelos del viernes y prepara un resumen de las opciones.\nIncluye el equipaje y los horarios.'
  for (const draft of ['Otra tarea', goal]) {
    await input.fill(draft)
    await expect(send).toBeEnabled()
    await expect.poll(() => input.evaluate(element => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1)
    const form = (await composer.boundingBox())!, text = (await input.boundingBox())!
    expect(text.width).toBeGreaterThanOrEqual(form.width - 34)
    expect(text.y).toBeGreaterThanOrEqual(form.y + 10)
    await expect.poll(() => send.evaluate(button => {
      const bounds = button.getBoundingClientRect()
      return button.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2))
    })).toBe(true)
    const button = (await send.boundingBox())!, activity = (await edge.boundingBox())!
    expect(button.y).toBeGreaterThanOrEqual(text.y + text.height)
    expect(activity.x).toBeCloseTo(form.x, 0)
    expect(activity.width).toBeCloseTo(form.width, 0)
    expect(activity.y >= button.y + button.height || activity.y + activity.height <= button.y ||
      activity.x >= button.x + button.width || activity.x + activity.width <= button.x).toBe(true)
  }
  const suggestions = page.getByRole('group', { name: 'Sugerencias de encargo' })
  for (const suggestion of await suggestions.getByRole('button').all()) {
    const bounds = (await suggestion.boundingBox())!
    expect(bounds.x).toBeGreaterThanOrEqual(18)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - 18)
    await suggestion.click({ trial: true })
  }
  await page.setViewportSize({ width: width === 320 ? 393 : 320, height: 852 })
  await expect.poll(() => input.evaluate(element => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1)
  await page.setViewportSize({ width, height: 852 })
  await expect.poll(() => input.evaluate(element => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1)
  if (process.env.NEXO_SCREENSHOTS) await page.screenshot({ path: testInfo.outputPath(`inicio-actividad-${width}.png`) })
  await send.click()
  await expect.poll(() => api.requests.filter(request => request.method === 'POST' && request.path === '/v1/missions')
    .map(request => (request.body as { goal: string }).goal)).toEqual([goal])
})

for (const width of [320, 393]) test(`Inicio encaja con tres tareas activas a ${width}px`, async ({ api, page }, testInfo) => {
  for (const goal of ['Preparar el viaje', 'Comparar las tarifas', 'Revisar el consumo']) api.seed(goal, 'running')
  await page.setViewportSize({ width, height: 852 })
  await page.goto('/')
  await expect.poll(() => api.connected).toBe(1)
  const suggestions = page.getByRole('group', { name: 'Sugerencias de encargo' })
  await expect(suggestions.getByRole('button')).toHaveCount(3)
  const edge = page.getByRole('region', { name: 'Actividad de Nexo' })
  await expect(edge.getByRole('button')).toHaveCount(3)
  for (const container of [suggestions, edge]) for (const button of await container.getByRole('button').all()) {
    const bounds = (await button.boundingBox())!
    expect(bounds.x).toBeGreaterThanOrEqual(18)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - 18)
    expect(await button.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
    await button.click({ trial: true })
  }
  if (process.env.NEXO_SCREENSHOTS) await page.screenshot({ path: testInfo.outputPath(`inicio-tres-tareas-${width}.png`) })
})

for (const width of [320, 393]) base(`las cuatro sugerencias Legacy quedan completas a ${width}px`, async ({ page }) => {
  await page.route('**/v1/browser', route => route.fulfill({ json: { available: true } }))
  await page.setViewportSize({ width, height: 852 })
  await page.goto('/')
  const suggestions = page.getByRole('group', { name: 'Sugerencias de encargo' }).getByRole('button')
  await expect(suggestions).toHaveCount(4)
  await expect.poll(() => page.getByRole('main').evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
  for (const suggestion of await suggestions.all()) {
    const bounds = (await suggestion.boundingBox())!
    expect(bounds.x).toBeGreaterThanOrEqual(18)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - 18)
    expect(await suggestion.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
    await suggestion.click({ trial: true })
  }
})

test('una misión parada no sale en Necesita tu OK aunque quede una atención antigua', async ({ api, page }) => {
  const mission = api.seed('Encargo interrumpido', 'waiting_user')
  api.emit(mission, { type: 'mission.failed', message: 'La ejecución se interrumpió', retryable: true })
  mission.state = 'failed'
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Encargo interrumpido' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Necesita tu OK' })).toHaveCount(0)
})

test('el borde muestra las misiones activas y se oculta al abrir una', async ({ api, page }) => {
  const mission = api.seed('Preparar el viaje', 'running')
  await page.goto('/')
  const edge = page.getByRole('region', { name: 'Actividad de Nexo' })
  const ring = edge.getByRole('button', { name: 'Preparar el viaje, En curso' })
  await ring.click()
  const bubble = edge.getByRole('dialog', { name: mission.goal })
  await expect(bubble).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(ring).toBeFocused()
  await expect(bubble).toHaveCount(0)
  await ring.click()
  await bubble.getByRole('button', { name: 'Abrir la misión' }).click()
  await expect(page.getByRole('article', { name: mission.goal, exact: true })).toBeVisible()
  await expect(edge).toHaveCount(0)
  await page.goto('/misiones')
  await expect(ring).toBeVisible()
})

test('puedes ocultar la pestaña con un gesto y recuperarla desde el asa', async ({ api, page }, testInfo) => {
  api.seed('Preparar el viaje', 'running')
  await page.goto('/')
  const edge = page.getByRole('region', { name: 'Actividad de Nexo' })
  const ring = edge.getByRole('button', { name: 'Preparar el viaje, En curso' })
  await expect(ring).toBeVisible()
  const { x, y, height } = (await ring.boundingBox())!
  if (testInfo.project.name === 'mobile') {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + 2, y: y + height / 2 }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 39, y: y + height / 2 }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await cdp.detach()
  } else {
    await page.mouse.move(x + 2, y + height / 2)
    await page.mouse.down()
    await page.mouse.move(x + 39, y + height / 2, { steps: 4 })
    await page.mouse.up()
  }
  await expect(ring).toHaveCount(0)
  const handle = edge.getByRole('button', { name: 'Volver a mostrar la actividad de Nexo' })
  await expect(handle).toBeVisible()
  if (process.env.NEXO_SCREENSHOTS) await page.screenshot({ path: testInfo.outputPath('borde-asa.png') })
  await handle.click()
  await expect(ring).toBeVisible()
})

test('Ahora no pospone la solicitud del borde sin autorizar la acción', async ({ api, page }, testInfo) => {
  const mission = api.seed('Preparar la reserva', 'waiting_user')
  const attention = [...api.items.values()][0]
  const choices: unknown[] = []
  await page.route('**/v1/attention/' + attention.id + '/resolve', async route => {
    choices.push(route.request().postDataJSON())
    await route.fulfill({ json: attention })
    api.emit(mission, { type: 'attention.deferred', itemId: attention.id })
    api.emit(mission, { type: 'mission.paused', reason: 'user' })
  })
  await page.goto('/')
  const edge = page.getByRole('region', { name: 'Actividad de Nexo' })
  await edge.getByRole('button', { name: /Preparar la reserva.*Necesita tu OK/ }).click()
  const bubble = edge.getByRole('dialog', { name: mission.goal })
  await expect(bubble.getByText(attention.title)).toBeVisible()
  if (process.env.NEXO_SCREENSHOTS) await page.screenshot({ path: testInfo.outputPath('borde-atencion.png') })
  await bubble.getByRole('button', { name: 'Ahora no' }).click()
  await expect(edge).toHaveCount(0)
  expect(choices).toEqual([{ choice: 'pause' }])
})

test('el avatar abre el modo de avisos y conserva Silencio al volver', async ({ page }, testInfo) => {
  let mode = 'all'
  const preferences = { attention: true, completed: true, failed: true, budget: true }
  await page.route('**/v1/notifications', route => route.fulfill({ json: { mode, preferences, publicKey: null } }))
  await page.route('**/v1/notifications/mode', route => {
    mode = route.request().postDataJSON().mode
    return route.fulfill({ json: { mode, preferences, publicKey: null } })
  })
  const avatar = page.getByRole('region', { name: 'Nexo, todo en marcha' }).getByRole('button', { name: 'Ajustes', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Modo de avisos' })
  await page.goto('/')
  await avatar.click({ delay: 650 })
  await expect(dialog.getByRole('radio', { name: 'Todo' })).toBeChecked()
  await dialog.getByText('Silencio', { exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(mode).toBe('none')
  await page.reload()
  await avatar.click({ delay: 650 })
  await expect(dialog.getByRole('radio', { name: 'Silencio' })).toBeChecked()
  if (process.env.NEXO_SCREENSHOTS) await page.screenshot({ path: testInfo.outputPath('borde-modo.png') })
})

test('Reservar muestra la acción exacta y solo aprueba esa solicitud', async ({ api, page }, testInfo) => {
  const mission = api.seed('Preparar el viaje a Lisboa', 'running')
  const target = 'https://example.org/reservas'
  const attention = api.ask(mission, {
    id: 'effect-' + 'a'.repeat(64), title: '¿Confirmas esta acción en el navegador?',
    action: { verb: 'submit', target, summary: 'Reservar', risks: ['send'] },
    preview: { type: 'text', editable: false, content: JSON.stringify({
      destino: target, acción: 'Reservar', campos: [{ name: 'Importe', value: '412 €' }],
    }) },
  })
  await page.goto('/')
  const edge = page.getByRole('region', { name: 'Actividad de Nexo' })
  await edge.getByRole('button', { name: /Preparar el viaje a Lisboa.*Necesita tu OK/ }).click()
  const bubble = edge.getByRole('dialog', { name: mission.goal })
  await expect(bubble.getByText(target, { exact: true })).toBeVisible()
  await expect(bubble.getByText('412 €', { exact: true })).toBeVisible()
  if (process.env.NEXO_SCREENSHOTS) await page.screenshot({ path: testInfo.outputPath('borde-reservar.png') })
  await bubble.getByRole('button', { name: 'Reservar', exact: true }).click()
  await expect(edge).toHaveCount(0)
  expect(api.requests.filter(request => request.path.endsWith('/resolve')).map(({ path, body }) => ({ path, body })))
    .toEqual([{ path: '/v1/attention/' + attention.id + '/resolve', body: { choice: 'approve' } }])
})

test('una novedad de rutina tiene prioridad sobre los anillos y resalta su tarjeta en Inicio', async ({ api, page }, testInfo) => {
  api.seed('Preparar el viaje', 'running')
  const routineId = 'precio-dreame'
  await page.route('**/v1/automations', route => route.fulfill({ json: [{
    id: routineId, title: 'Precio del Dreame', active: true, nextAt: null,
    trigger: { kind: 'watch', url: 'https://example.org/precio', everyMinutes: 1440 },
    action: { kind: 'mission', goal: 'Vigila el precio' }, lastNotice: '89 €',
  }] }))
  await page.goto('/')
  const edge = page.getByRole('region', { name: 'Actividad de Nexo' })
  const ring = edge.getByRole('button', { name: 'Preparar el viaje, En curso' })
  await expect(ring).toBeVisible()
  await expect.poll(() => api.connected).toBe(1)
  const show = (id: string, duration: number) => api.publish({ type: 'edge.flash', id, expiresAt: Date.now() + duration,
    item: { kind: 'flash', routineId, text: '89 €', badge: '€', delta: '↓ 28,8 %', tone: 'down' } })
  show('uno', 2000)
  const flash = edge.getByRole('button', { name: /89 €/ })
  await expect(flash).toBeVisible()
  await expect(flash.getByText('↓ 28,8 %')).toBeVisible()
  await expect(flash.getByText('€', { exact: true })).toBeVisible()
  await expect(ring).toHaveCount(0)
  await expect(ring).toBeVisible()
  show('dos', 5000)
  if (process.env.NEXO_SCREENSHOTS) {
    await expect(flash).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('borde-flash.png'), animations: 'disabled' })
  }
  await flash.click()
  await expect(page).toHaveURL(/novedad=precio-dreame/)
  const news = page.getByRole('region', { name: 'Novedades' })
  const card = news.getByRole('button', { name: 'Precio del Dreame' })
  await expect(card).toBeInViewport()
  await expect(card).toBeFocused()
  await expect(news.getByText('89 €', { exact: true })).toBeVisible()
  if (process.env.NEXO_SCREENSHOTS) await page.screenshot({ path: testInfo.outputPath('borde-flash-novedad.png') })
  await card.click()
  await expect(page).toHaveURL(/rutina=precio-dreame/)
  await expect(page.getByRole('heading', { name: 'Precio del Dreame' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Detalle del tema' }).getByText('89 €', { exact: true })).toBeVisible()
  await expect(edge).toHaveCount(0)
})
