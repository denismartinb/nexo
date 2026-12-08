import { base as test, test as f1, expect } from './f1-fixture'
import { createMission, openMission, waitForState } from './helpers'

test('las pills admiten gestos horizontales sin desplazar verticalmente el carrusel ni Inicio', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Gestos táctiles móviles')
  await page.route('**/v1/browser', route => route.fulfill({ json: { available: true } }))
  await page.goto('/')
  const row = page.getByRole('group', { name: 'Sugerencias de encargo' })
  await expect(row).toBeVisible()
  await expect(row.getByRole('button', { name: 'Tarea en una web', exact: true })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  expect(await row.evaluate(element => element.scrollWidth - element.clientWidth)).toBeGreaterThan(50)
  const bounds = (await row.boundingBox())!
  expect((await row.getByRole('button', { name: 'Web', exact: true }).boundingBox())!.y).toBe(bounds.y)
  const main = page.locator('main')
  const before = await main.evaluate(element => element.scrollTop)
  const cdp = await page.context().newCDPSession(page)
  async function swipe(dx: number, dy: number) {
    const x = bounds.x + bounds.width * .7, y = bounds.y + bounds.height / 2
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let step = 1; step <= 8; step++) await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove', touchPoints: [{ x: x + dx * step / 8, y: y + dy * step / 8 }],
    })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  await swipe(0, -100)
  expect(await main.evaluate(element => element.scrollTop)).toBe(before)
  expect((await row.boundingBox())!.y).toBe(bounds.y)
  await expect(row).toHaveCSS('touch-action', 'pan-x')
  expect(await row.evaluate(element => element.scrollHeight <= element.clientHeight)).toBe(true)
  await swipe(-200, -25)
  await expect.poll(() => row.evaluate(element => element.scrollLeft)).toBeGreaterThan(50)
  expect(await main.evaluate(element => element.scrollTop)).toBe(before)
  expect((await row.boundingBox())!.y).toBe(bounds.y)
  await row.getByRole('button').last().scrollIntoViewIfNeeded()
  const last = (await row.getByRole('button').last().boundingBox())!
  expect(last.x + last.width).toBeLessThanOrEqual(bounds.x + bounds.width)
  expect(await row.evaluate(element => element.scrollLeft <= element.scrollWidth - element.clientWidth)).toBe(true)
})

test('acompaña altura y desplazamiento del visual viewport sin reservar hueco a la navegación', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'Geometría del teclado móvil, no emula el teclado nativo de iOS')
  await page.addInitScript(() => {
    const viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 })
    Object.defineProperty(window, 'visualViewport', { value: viewport })
  })
  await page.goto('/')
  await page.getByLabel('Pide lo que quieras', { exact: true }).focus()
  const nav = page.getByRole('navigation', { name: 'Navegación principal' })
  await expect(nav).toBeVisible()
  await page.evaluate(() => {
    Object.assign(window.visualViewport!, { height: 320, offsetTop: 137 })
    window.visualViewport!.dispatchEvent(new Event('resize'))
  })
  const app = page.locator('[data-brisa-main]')
  await expect.poll(async () => Math.round((await app.boundingBox())!.y)).toBe(137)
  expect(Math.round((await app.boundingBox())!.height)).toBe(320)
  await expect(nav).toBeHidden()
  const form = (await page.getByRole('form', { name: 'Nuevo encargo' }).boundingBox())!
  expect(form.y + form.height).toBeLessThanOrEqual(137 + 320 - 8)
  await page.evaluate(() => {
    Object.assign(window.visualViewport!, { offsetTop: 181 })
    window.visualViewport!.dispatchEvent(new Event('scroll'))
  })
  await expect.poll(async () => Math.round((await app.boundingBox())!.y)).toBe(181)
  await page.getByLabel('Pide lo que quieras', { exact: true }).blur()
  await page.evaluate(() => {
    Object.assign(window.visualViewport!, { height: 844, offsetTop: 0 })
    window.visualViewport!.dispatchEvent(new Event('resize'))
  })
  await expect.poll(async () => Math.round((await app.boundingBox())!.y)).toBe(0)
  await expect(nav).toBeVisible()
})

f1('una actualización del stream fallida no hace desaparecer el aviso ni mueve el compositor durante el reintento', async ({ page, api }) => {
  const mission = api.seed('Informe de conexión estable')
  let failed = false, hold = false
  let release!: () => void, reached!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const waiting = new Promise<void>(resolve => { reached = resolve })
  await page.route('**/v1/automations', async route => {
    if (hold) { reached(); await gate }
    if (failed) await route.fulfill({ status: 500, json: { error: 'La operación no se pudo completar.' } })
    else await route.continue()
  })
  const initialLoad = page.waitForResponse(response => response.url().endsWith('/v1/automations') && response.ok())
  await openMission(page, mission)
  await initialLoad
  const notice = page.getByRole('alert')
  await expect(notice).toBeHidden()
  await expect.poll(() => api.connected).toBe(1)
  failed = true
  api.publish({ type: 'routine.fired', routineId: 'routine-1', state: 'started' })
  await expect(notice).toBeVisible()
  const form = page.getByRole('form', { name: 'Responder a Nexo' })
  const before = (await form.boundingBox())!.y
  hold = true
  await notice.getByRole('button', { name: 'Reintentar', exact: true }).click()
  await waiting
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await expect(notice).toBeVisible()
  expect((await form.boundingBox())!.y).toBe(before)
  failed = false; release()
  await expect(notice).toBeHidden()
})

test('dos envíos en el mismo turno de eventos generan una única petición de creación', async ({ page }) => {
  await page.goto('/')
  const form = page.getByRole('form', { name: 'Nuevo encargo' })
  await form.locator('textarea').fill('Informe de envío único ' + crypto.randomUUID().slice(0, 8))
  await expect(form.getByRole('button', { name: 'Pedir', exact: true })).toBeEnabled()
  const posts: string[] = []
  page.on('request', req => { if (req.method() === 'POST' && req.url().endsWith('/v1/missions')) posts.push(req.postData()!) })
  await form.evaluate(element => { (element as HTMLFormElement).requestSubmit(); (element as HTMLFormElement).requestSubmit() })
  await expect(page).toHaveURL(/\/chat\?m=[a-f0-9]{64}$/)
  expect(posts).toHaveLength(1)
})

f1('los eventos internos no arrastran hacia abajo a quien está leyendo el chat', async ({ page, api }) => {
  const mission = api.seed('Lectura sin saltos', 'running')
  for (let index = 0; index < 50; index++) {
    api.message(mission, index % 2 ? 'assistant' : 'user', ('Mensaje ' + index + ' con contexto. ').repeat(30))
  }
  const article = await openMission(page, mission)
  const thread = page.getByLabel('Chat de esta misión', { exact: true })
  await expect(article).toContainText('Entendiendo lo que necesitas')
  const before = await thread.evaluate(element => {
    element.scrollTop = element.scrollHeight - element.clientHeight - 80
    element.dispatchEvent(new Event('scroll'))
    return element.scrollTop
  })
  await expect.poll(() => api.connected).toBe(1)
  api.emit(mission, { type: 'status.changed', phrase: 'Comprobando el resultado' })
  await expect(article).toContainText('Comprobando el resultado')
  expect(Math.abs(await thread.evaluate(element => element.scrollTop) - before)).toBeLessThan(1)
  await thread.evaluate(element => { element.scrollTop = element.scrollHeight; element.dispatchEvent(new Event('scroll')) })
  await page.getByLabel('Pide lo que quieras', { exact: true }).fill('Una respuesta con contexto\n'.repeat(6))
  await expect.poll(() => thread.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(1)
})

test('el chat no expone el informe interno al agotarse la recuperación automática', async ({ page, request }) => {
  const mission = await createMission(request, 'Resultado con recuperación agotada ' + crypto.randomUUID().slice(0, 8))
  await waitForState(request, mission.id, 'completed')
  const detail = await (await request.get('/v1/missions/' + mission.id)).json()
  const diagnostic = 'VERIFIER_INTERNAL_REASON: el entregable no demuestra la operación y se agotó el presupuesto.'
  await page.route('**/v1/missions/' + mission.id, route => route.fulfill({ json: {
    ...detail, state: 'waiting', block: { kind: 'recovery', message: diagnostic.repeat(10) },
    events: [...detail.events, { id: detail.events.at(-1).id + 1 }],
  } }))
  const article = await openMission(page, mission)
  await expect(article).toContainText('No he podido completar este encargo.')
  await expect(article).not.toContainText('No pude validar la entrega después de varios intentos.')
  await expect(article).not.toContainText('VERIFIER_INTERNAL_REASON')
  await expect(article.getByRole('button', { name: 'Abrir documento', exact: true })).toHaveCount(0)
  await expect(article.getByRole('button', { name: 'Continuar encargo', exact: true })).toHaveCount(0)
  await article.getByText('Ver progreso', { exact: true }).click()
  await expect(article).not.toContainText('Modelo:')
})

test('el extracto Legacy permite adjuntar y reanuda el mismo hilo', async ({ page, request }) => {
  const mission = await createMission(request, 'Analiza este extracto y dime en qué gasto más')
  expect(mission.state).toBe('waiting')
  expect(mission.events.some(event => event.type === 'mission.completed')).toBe(false)
  const article = await openMission(page, mission)
  await expect(article.getByText(/adjuntar el documento o pegar/)).toBeVisible()
  await expect(article.getByText('Abrir lienzo', { exact: true })).toHaveCount(0)
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Adjuntar archivos', exact: true }).click()
  const buffer = Buffer.from('concepto,importe\nMetro,23\n')
  await (await chooser).setFiles({ name: 'extracto.csv', mimeType: 'text/csv', buffer })
  const sent = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/' + mission.id + '/chat'))
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  expect((await sent).postDataJSON()).toEqual({ text: 'Adjunto el documento.', attachments: [{ name: 'extracto.csv', data: buffer.toString('base64') }] })
  await waitForState(request, mission.id, 'completed')
})

test('un reintento interno muestra solo actividad pública', async ({ page, request }) => {
  const mission = await createMission(request, 'Resultado con recuperación en curso ' + crypto.randomUUID().slice(0, 8))
  await waitForState(request, mission.id, 'completed')
  const detail = await (await request.get('/v1/missions/' + mission.id)).json()
  const diagnostic = 'RETRY_INTERNAL_REASON: prueba interna del verificador'
  await page.route('**/v1/missions/' + mission.id, route => route.fulfill({ json: {
    ...detail, state: 'running', retrying: { attempt: 2, at: Date.now(), message: diagnostic },
  } }))
  const article = await openMission(page, mission)
  await expect(article.getByRole('status')).toHaveText('Tu equipo está trabajando')
  await expect(page.locator('body')).not.toContainText('RETRY_INTERNAL_REASON')
})

test('enviar desde una posición anterior muestra el turno nuevo al final', async ({ page, request }) => {
  const goal = 'Informe extenso ' + crypto.randomUUID().slice(0, 8) + ': ' + 'Texto de referencia para analizar. '.repeat(45)
  const mission = await createMission(request, goal)
  await waitForState(request, mission.id, 'completed')
  const article = await openMission(page, mission)
  const thread = page.getByLabel('Chat de esta misión', { exact: true })
  await expect.poll(() => thread.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(200)
  await thread.evaluate(element => { element.scrollTop = element.scrollHeight - element.clientHeight - 80; element.dispatchEvent(new Event('scroll')) })
  const correction = 'Añade una conclusión.\nConserva el contexto anterior.'
  await page.getByLabel('Pide lo que quieras', { exact: true }).fill(correction)
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  await expect(article).toContainText(correction)
  await expect.poll(() => thread.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(1)
})

f1('una aprobación pendiente no queda debajo de una pregunta posterior ni oculta el turno nuevo', async ({ page, api }) => {
  const mission = api.seed('Prepara un borrador y decide si compartirlo', 'waiting_user')
  const article = await openMission(page, mission)
  const approval = article.getByLabel('Decisión pendiente', { exact: true })
  await expect(approval).toBeVisible()
  const question = 'Explica el borrador.\nNo lo envíes todavía.'
  await page.getByLabel('Pide lo que quieras', { exact: true }).fill(question)
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  const message = article.getByText(question, { exact: true })
  await expect(message).toBeVisible()
  const earlier = (await approval.boundingBox())!, later = (await message.boundingBox())!
  const viewport = (await page.getByLabel('Chat de esta misión', { exact: true }).boundingBox())!
  expect(earlier.y + earlier.height).toBeLessThanOrEqual(later.y)
  expect(later.y).toBeGreaterThanOrEqual(viewport.y)
  expect(later.y + later.height).toBeLessThanOrEqual(viewport.y + viewport.height)
})

f1('la entrega terminada permanece antes de la réplica de cuatro líneas y no la oculta', async ({ page, api }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 700 })
  const mission = api.seed('Informe sencillo')
  const article = await openMission(page, mission)
  const question = 'Añade tres prioridades.\nSepara los responsables.\nIndica las dependencias.\nCierra con una conclusión.'
  await page.getByLabel('Pide lo que quieras', { exact: true }).fill(question)
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  const message = article.getByText(question, { exact: true })
  await expect(message).toBeVisible()
  const earlier = (await article.getByRole('button', { name: 'Abrir documento', exact: true }).boundingBox())!, later = (await message.boundingBox())!
  const viewport = (await page.getByLabel('Chat de esta misión', { exact: true }).boundingBox())!
  expect(earlier.y + earlier.height).toBeLessThanOrEqual(later.y)
  expect(later.y).toBeGreaterThanOrEqual(viewport.y)
  expect(later.y + later.height).toBeLessThanOrEqual(viewport.y + viewport.height)
})
