import { base as test, test as f1, expect } from './f1-fixture'
import { openMission, accessible } from './helpers'

test('Inicio oculta la tarea en una web si el operador no está configurado', async ({ page }) => {
  await page.route('**/v1/browser', route => route.fulfill({ json: { available: false } }))
  const capability = page.waitForResponse(response => response.url().endsWith('/v1/browser') && response.ok())
  await page.goto('/')
  await capability
  const suggestions = page.getByRole('group', { name: 'Sugerencias de encargo' })
  await expect(suggestions.getByRole('button', { name: 'Web', exact: true })).toBeVisible()
  await expect(suggestions.getByRole('button', { name: 'Tarea en una web', exact: true })).toHaveCount(0)
})

test('la tarea en una web envía la URL al crear el encargo y conserva el borrador si falla', async ({ page }) => {
  await page.route('**/v1/browser', route => route.fulfill({ json: { available: true } }))
  await page.route('**/v1/missions', route => route.request().method() === 'POST'
    ? route.fulfill({ status: 503, json: { error: 'Operador de navegador no configurado.' } })
    : route.fallback())
  await page.goto('/')
  await page.getByRole('button', { name: 'Tarea en una web', exact: true }).click()
  const composer = page.getByLabel('Pide lo que quieras', { exact: true })
  await expect(composer).toHaveValue('')
  await composer.fill('Comprueba https://example.com')
  const submission = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/v1/missions'))
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  expect((await submission).postDataJSON()).toMatchObject({ goal: 'Comprueba https://example.com', browserUrl: 'https://example.com' })
  await expect(page.getByRole('alert')).toContainText('Operador de navegador no configurado')
  await expect(composer).toHaveValue('Comprueba https://example.com')
})

f1('crea desde Inicio, entrega en su propio chat y permite corregir', async ({ page, request }, info) => {
  const goal = 'Prepara un informe de lectura ' + crypto.randomUUID().slice(0, 8)
  await page.goto('/')
  await accessible(page)
  await page.getByLabel('Pide lo que quieras', { exact: true }).fill(goal)
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  await expect(page).toHaveURL(/\/chat\?m=[a-f0-9]{64}$/)
  const article = page.getByRole('article', { name: goal, exact: true })
  await expect(article).toContainText('Respuesta del proveedor de pruebas')
  await accessible(page)
  const desktop = info.project.name === 'desktop'
  if (desktop) {
    await article.getByRole('button', { name: 'Abrir documento', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Cerrar lienzo', exact: true })).toBeVisible()
  }
  const canvas = new URL(page.url()).searchParams.get('lienzo')
  await expect(article.getByRole('button', { name: 'Responder', exact: true })).toHaveCount(0)
  const correction = 'Añade una conclusión sobre accesibilidad.'
  await page.getByLabel('Pide lo que quieras', { exact: true }).fill(correction)
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  await expect(article).toContainText(correction)
  if (desktop) {
    await expect(page).toHaveURL(url => url.searchParams.get('lienzo') === canvas)
    await expect(page.getByRole('button', { name: 'Cerrar lienzo', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Cerrar lienzo', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Cerrar lienzo', exact: true })).not.toBeVisible()
  }
  const id = new URL(page.url()).searchParams.get('m')!
  await expect(article).toContainText('He incorporado la corrección.')
  const detail = await (await request.get('/v1/missions/' + id)).json()
  expect(detail.events.at(-1)).toMatchObject({ type: 'message.completed', role: 'assistant' })
  await page.reload()
  await expect(article).toContainText(correction)
  await page.getByRole('button', { name: 'Volver a Inicio', exact: true }).click()
  await expect(page).toHaveURL('/')
  await page.goForward()
  await expect(article).toContainText(correction)
  await page.goBack()
  await expect(page).toHaveURL('/')
})

for (const choice of ['approve', 'reject'] as const) f1(`una decisión explícita ${choice === 'approve' ? 'continúa' : 'detiene'} la acción`, async ({ page, api }) => {
  const created = api.seed('Aprueba el informe ' + choice, 'waiting_user')
  const item = [...api.items.values()][0]
  const article = await openMission(page, created)
  const action = article.getByRole('button', { name: choice === 'approve' ? 'Aprobar' : 'Todavía no', exact: true })
  await expect(action).toBeVisible()
  const approval = article.getByRole('region', { name: 'Decisión pendiente', exact: true })
  await expect(approval).toContainText('Preparar la entrega')
  await expect(approval).toContainText('Redactar un resultado útil para el objetivo.')
  await expect(approval).toContainText(created.goal)
  await expect(approval).toContainText('No envía ni publica nada.')
  await expect(action).toBeEnabled()
  await accessible(page)
  const [resolution] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/v1/attention/' + item.id + '/resolve')),
    action.click(),
  ])
  expect(resolution.ok()).toBe(true)
  expect(resolution.request().postDataJSON()).toEqual({ choice })
  expect(api.items.get(item.id)?.resolution?.choice).toBe(choice)
  expect(created.state).toBe(choice === 'approve' ? 'completed' : 'failed')
  expect(created.events.findLast(event => event.type === 'plan.updated')?.steps[1].state).toBe(choice === 'approve' ? 'done' : 'skipped')
  await expect(approval).toHaveCount(0)
  await expect(article).toContainText(choice === 'approve' ? 'Autorizado' : 'Ese paso no se hará')
  if (choice === 'reject') {
    await expect(article).not.toContainText('No he podido terminar este encargo')
    await expect(article.getByRole('button', { name: 'Reintentar', exact: true })).toHaveCount(0)
  } else await expect(article.getByRole('button', { name: 'Abrir documento', exact: true })).toBeVisible()
})

test('Tu día muestra una rutina real y permite pausarla y reactivarla', async ({ page, request }) => {
  const title = 'Lectura diaria ' + crypto.randomUUID().slice(0, 8)
  const response = await request.post('/v1/automations', { data: { title,
    trigger: { kind: 'schedule', everyMinutes: 1440 }, action: { kind: 'mission', goal: 'Prepara un resumen de lectura.' } } })
  expect(response.ok()).toBe(true)
  await page.goto('/')
  const toggle = page.getByRole('switch', { name: title, exact: true })
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  expect((await (await request.get('/v1/automations')).json()).find((rule: { title: string }) => rule.title === title).active).toBe(false)
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await accessible(page)
})

test('Ajustes cambia los avisos con interruptores accesibles', async ({ page }) => {
  const preferences = { attention: true, completed: true, failed: true, budget: true }
  await page.route('**/v1/notifications', route => route.fulfill({ json: { preferences, publicKey: null } }))
  await page.route('**/v1/notifications/preferences', route => {
    expect(route.request().postDataJSON()).toEqual({ kind: 'completed', enabled: false })
    preferences.completed = false
    return route.fulfill({ json: { preferences, publicKey: null } })
  })
  await page.goto('/chat?ajustes=1')
  const toggle = page.getByRole('switch', { name: 'Misiones completadas' })
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await toggle.press('Space')
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
})

test('Ajustes abre una pantalla propia y permite volver a Inicio', async ({ page }, info) => {
  await page.goto('/')
  const settings = page.getByRole('region', { name: 'Tu equipo, en marcha' }).getByRole('button', { name: 'Ajustes', exact: true })
  const avatarResponse = await page.request.get('/v1/me/avatar')
  expect(avatarResponse.ok()).toBe(true)
  const { initials } = await avatarResponse.json()
  expect(initials).toMatch(/^.{1,2}$/u)
  await expect(settings).toHaveText(initials)
  await expect(settings).toHaveAttribute('title', 'Ajustes')
  await expect(settings).toHaveCSS('cursor', 'pointer')
  await expect(settings).toHaveCSS('border-radius', '50%')
  if (info.project.name === 'mobile') {
    const button = await settings.boundingBox()
    const greeting = await page.getByRole('heading', { level: 1 }).boundingBox()
    expect(button!.y + button!.height).toBeLessThanOrEqual(greeting!.y)
  }
  await settings.click()
  const heading = page.getByRole('heading', { name: 'Ajustes', exact: true })
  await expect(heading).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Avisos', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Tus chats' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Tu día' })).toHaveCount(0)
  const theme = page.getByRole('group', { name: 'Tema' })
  await expect(theme.getByRole('button')).toHaveText(['Sistema', 'Claro', 'Oscuro'])
  const provider = page.getByRole('group', { name: 'Conexión para tareas nuevas' })
  await expect(provider.getByRole('button', { name: 'Vertex', exact: true })).toBeVisible()
  const shots = process.env.NEXO_SETTINGS_SHOTS
  if (shots) {
    await theme.getByRole('button', { name: 'Oscuro' }).click()
    await expect(theme.getByRole('button', { name: 'Oscuro' })).toHaveAttribute('aria-pressed', 'true')
    await page.screenshot({ path: shots + '/ajustes-30-noche-' + info.project.name + '.png', animations: 'disabled', fullPage: true })
    await theme.getByRole('button', { name: 'Sistema' }).click()
  }
  await accessible(page)
  await page.getByRole('button', { name: 'Inicio', exact: true }).click()
  await expect(heading).not.toBeVisible()
  await expect(page).toHaveURL('/')
  await settings.focus()
  await settings.press('Enter')
  await expect(heading).toBeVisible()
})

test('los ejemplos de Inicio rotan sin cambiar la etiqueta y paran al editar o reducir movimiento', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.clock.install()
  await page.goto('/')
  const input = page.getByRole('textbox', { name: 'Pide lo que quieras', exact: true })
  await page.clock.runFor(3300)
  await expect(input).toHaveAttribute('placeholder', 'Resume las noticias de hoy')
  await page.clock.runFor(4400)
  await expect(input).toHaveAttribute('placeholder', 'Diseña un cartel para mi tienda')
  await input.focus()
  await page.clock.runFor(5000)
  await expect(input).toHaveAttribute('placeholder', 'Pide lo que quieras…')
  await input.fill('Mi encargo')
  await input.blur()
  await page.clock.runFor(5000)
  await expect(input).toHaveValue('Mi encargo')
  await expect(input).toHaveAttribute('placeholder', 'Pide lo que quieras…')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await input.clear()
  await input.blur()
  await page.clock.runFor(5000)
  await expect(input).toHaveAttribute('placeholder', 'Pide lo que quieras…')
})

test('guarda, recarga y elimina la foto real del avatar', async ({ page }) => {
  let photo: string | null = null
  await page.route('**/v1/me/avatar', route => {
    if (route.request().method() === 'PATCH') ({ photo } = route.request().postDataJSON())
    return route.fulfill({ json: { initials: 'LP', photo } })
  })
  await page.goto('/')
  const avatar = page.getByRole('button', { name: 'Ajustes', exact: true })
  await expect(avatar).toHaveText('LP')
  await avatar.click()
  const input = page.getByLabel('Subir foto de perfil')
  await input.setInputFiles({ name: 'no.txt', mimeType: 'text/plain', buffer: Buffer.from('texto') })
  await expect(page.getByRole('alert')).toContainText('Selecciona un JPEG, PNG o WebP')
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 400
    canvas.height = 300
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'red'
    ctx.fillRect(0, 0, 400, 300)
    ctx.fillStyle = 'blue'
    ctx.fillRect(0, 0, 48, 300)
    return canvas.toDataURL().split(',')[1]
  })
  await input.setInputFiles({ name: 'perfil.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') })
  await expect(page.getByText('Foto guardada.')).toBeVisible()
  await page.getByRole('button', { name: 'Inicio', exact: true }).click()
  await page.reload()
  await expect(avatar.locator('img')).toBeVisible()
  const pixels = await avatar.locator('img').evaluate(async (img: HTMLImageElement) => {
    await img.decode()
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    return [img.naturalWidth, img.naturalHeight, ...ctx.getImageData(0, 0, 1, 1).data]
  })
  expect(pixels.slice(0, 2)).toEqual([256, 256])
  expect(pixels[2]).toBeGreaterThan(240)
  expect(pixels[4]).toBeLessThan(15)
  await avatar.click()
  await page.getByRole('button', { name: 'Quitar foto' }).click()
  await expect(page.getByText('Foto eliminada.')).toBeVisible()
  await page.getByRole('button', { name: 'Inicio', exact: true }).click()
  await page.reload()
  await expect(avatar).toHaveText('LP')
  await expect(avatar.locator('img')).toHaveCount(0)
})

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`el héroe sigue visible después de pulsarlo (${reducedMotion})`, async ({ page }, info) => {
    await page.emulateMedia({ reducedMotion })
    await page.goto('/')
    const hero = page.getByRole('region', { name: 'Tu equipo, en marcha', exact: true })
    const position = { x: 200, y: 180 }
    if (info.project.name === 'mobile') await hero.tap({ position })
    else await hero.click({ position })
    await expect(hero.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(hero.locator('canvas[class*="_particles_"]')).toBeVisible()
    await expect(hero.locator('[class*="_flash_"]')).toHaveCount(0)
    await expect(hero.getByRole('button', { name: /^(HAZLO|HECHO|LISTO)$/ })).toHaveCount(0)
    await expect(page.getByLabel('Pide lo que quieras', { exact: true })).toBeVisible()
    await accessible(page)
  })
}

test('sin conexión mantiene el borrador y desactiva el envío', async ({ page, context }) => {
  await page.goto('/')
  await page.getByLabel('Pide lo que quieras', { exact: true }).fill('Guarda este borrador')
  await expect(page.getByRole('button', { name: 'Pedir', exact: true })).toBeEnabled()
  try {
    await context.setOffline(true)
    await expect(page.locator('main').getByText('Sin conexión', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Pedir', exact: true })).toBeDisabled()
    await expect(page.getByLabel('Pide lo que quieras', { exact: true })).toHaveValue('Guarda este borrador')
  } finally { await context.setOffline(false) }
  await expect(page.getByRole('button', { name: 'Pedir', exact: true })).toBeEnabled()
})

test('el héroe y el compositor conservan las cajas Brisa', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const hero = await page.getByRole('region', { name: 'Tu equipo, en marcha', exact: true }).boundingBox()
  const form = await page.getByRole('form', { name: 'Nuevo encargo', exact: true }).boundingBox()
  const mobile = info.project.name === 'mobile'
  expect(hero!.x).toBe(mobile ? 10 : 12)
  expect(hero!.y).toBe(mobile ? 10 : 12)
  expect(hero!.width).toBe(mobile ? 370 : 1416)
  expect(hero!.height).toBe(mobile ? 350 : 420)
  expect(form!.height).toBe(mobile ? 58 : 68)
  expect(form!.y).toBe(mobile ? 330 : 400)
  expect(form!.width).toBe(mobile ? 354 : 760)
  const type = await page.getByRole('heading', { level: 1 }).evaluate(element => {
    const style = getComputedStyle(element)
    return { size: style.fontSize, weight: style.fontWeight, family: style.fontFamily }
  })
  expect(type.size).toBe(mobile ? '24px' : '17px')
  expect(type.weight).toBe(mobile ? '600' : '500')
  expect(type.family.startsWith(mobile ? '"Inter Tight"' : 'Inter')).toBe(true)
  if (mobile) {
    const navigation = page.getByRole('navigation', { name: 'Navegación principal' })
    await expect(navigation.getByRole('button', { name: /^Chat(?: \d+)?$/ })).toBeVisible()
    const nav = await navigation.boundingBox()
    expect(nav!.width).toBe(232)
    expect(nav!.height).toBe(56)
    expect(nav!.y).toBe(766)
  }
  expect(await page.locator('body').evaluate(element => element.scrollWidth)).toBe(mobile ? 390 : 1440)
})
