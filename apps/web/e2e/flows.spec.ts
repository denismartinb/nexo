import { test, expect } from '@playwright/test'
import { createMission, openMission, waitForState, accessible } from './helpers'

test('Necesita tu OK no navega cuando no hay decisiones', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'El contador solo se muestra en escritorio')
  await page.route('**/v1/day', route => route.fulfill({ json: { working: 0, pending: 0, missions: [] } }))
  await page.route('**/v1/agenda', route => route.fulfill({ json: { next: [], recent: [], pendingEmail: [] } }))
  await page.goto('/')
  await expect(page.getByRole('button', { name: /Necesita tu OK.*0/ })).toBeDisabled()
  await expect(page).toHaveURL(/\/$/)
})

test('la tarea en una web usa el operador real, no una respuesta de texto simulada', async ({ page }) => {
  const capability = page.waitForResponse(response => new URL(response.url()).pathname === '/v1/browser')
  await page.goto('/')
  expect(await (await capability).json()).toMatchObject({ available: false })
  await expect(page.getByRole('button', { name: 'Tarea en una web', exact: true })).toHaveCount(0)
  await page.route('**/v1/browser', route => route.fulfill({ json: { available: true } }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Tarea en una web', exact: true }).click()
  await expect(page.getByLabel('Pide lo que quieras', { exact: true })).toHaveValue('')
  await page.getByLabel('Pide lo que quieras', { exact: true }).fill('Comprueba https://example.com')
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Operador de navegador no configurado')
  await expect(page.getByLabel('Pide lo que quieras', { exact: true })).toHaveValue('Comprueba https://example.com')
})

test('crea desde Inicio, entrega en su propio chat y permite corregir', async ({ page, request }, info) => {
  const goal = 'Prepara un informe de lectura ' + crypto.randomUUID().slice(0, 8)
  await page.goto('/')
  await accessible(page)
  await page.getByLabel('Pide lo que quieras', { exact: true }).fill(goal)
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  await expect(page).toHaveURL(/\/chat\?m=[a-f0-9]{64}$/)
  const article = page.getByRole('article', { name: goal, exact: true })
  await expect(article).toContainText('Propuesta para avanzar')
  await accessible(page)
  const desktop = info.project.name === 'desktop'
  if (desktop) {
    await article.getByRole('button', { name: 'Abrir documento', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Cerrar resultado', exact: true })).toBeVisible()
  }
  const canvas = new URL(page.url()).searchParams.get('lienzo')
  await expect(article.getByRole('button', { name: 'Responder', exact: true })).toHaveCount(0)
  const correction = 'Añade una conclusión sobre accesibilidad.'
  await page.getByLabel('Pide lo que quieras', { exact: true }).fill(correction)
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  await expect(article).toContainText(correction)
  if (desktop) {
    await expect(page).toHaveURL(url => url.searchParams.get('lienzo') === canvas)
    await expect(page.getByRole('button', { name: 'Cerrar resultado', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Cerrar resultado', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Cerrar resultado', exact: true })).not.toBeVisible()
  }
  const id = new URL(page.url()).searchParams.get('m')!
  await expect.poll(async () => (await (await request.get('/v1/missions/' + id)).json()).chat.at(-1)?.role).toBe('assistant')
  await page.reload()
  await expect(article).toContainText(correction)
  await page.getByRole('button', { name: desktop ? 'Ver todos los chats' : 'Inicio', exact: true }).click()
  await expect(page).toHaveURL(desktop ? '/chat' : '/')
  await page.goBack()
  await expect(article).toContainText(correction)
})

test('un login sin preset conserva la captura y no ofrece campos para enviar credenciales', async ({ page, request }) => {
  const goal = 'haz login en movistar.es'
  const noWorker = await request.post('/v1/missions', { data: { goal }, headers: { 'Idempotency-Key': crypto.randomUUID() } })
  expect(noWorker.status()).toBe(503)
  const id = 'a'.repeat(64)
  const mission = { id, goal, state: 'waiting', browserUrl: 'https://movistar.es/', model: 'scripted',
    block: { kind: 'browser-login', message: 'Necesito tus credenciales para continuar' }, plan: [], steps: {},
    chat: [{ role: 'user', text: goal }], decisions: [], events: [] }
  await page.route('**/v1/missions', route => {
    if (route.request().method() !== 'POST') return route.continue()
    expect(route.request().postDataJSON()).toEqual({ goal })
    return route.fulfill({ status: 202, json: mission })
  })
  await page.route('**/v1/missions/' + id, route => route.fulfill({ json: mission }))
  await page.route('**/v1/browser/' + id + '/frames', route => route.fulfill({ contentType: 'text/event-stream',
    body: 'event: frame\ndata: ' + JSON.stringify({ revision: 1, phase: 'agent', title: 'Inicio de sesión', url: mission.browserUrl,
      jpeg: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9r8AAAAASUVORK5CYII=', fields: [], forms: [] }) + '\n\n',
  }))
  await page.goto('/')
  await page.getByLabel('Pide lo que quieras', { exact: true }).fill(goal)
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  const card = page.getByRole('region', { name: 'Acceso al sitio' })
  await expect(card.getByText('Necesito tus credenciales para continuar')).toBeVisible()
  await expect(page.getByRole('img', { name: /Inicio de sesión/ })).toBeVisible()
  await expect(page.getByLabel('Pide lo que quieras', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Abrir navegador' }).click()
  const panel = page.getByRole('region', { name: 'Navegador de la misión' })
  await expect(panel.getByRole('img', { name: /captura/ })).toBeVisible()
  await expect(panel.getByRole('textbox')).toHaveCount(0)
})

for (const choice of ['approve', 'reject'] as const) test(`una decisión explícita ${choice === 'approve' ? 'continúa' : 'detiene'} la acción`, async ({ page, request }) => {
  const created = await createMission(request, 'Aprueba el informe ' + choice + ' ' + crypto.randomUUID().slice(0, 8))
  await waitForState(request, created.id, 'waiting')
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
  await action.click()
  await waitForState(request, created.id, choice === 'approve' ? 'completed' : 'failed')
  const detail = await (await request.get('/v1/missions/' + created.id)).json()
  expect(detail.decisions[0].choice).toBe(choice)
  expect(detail.steps.entrega.state).toBe(choice === 'approve' ? 'done' : 'rejected')
  await expect(article).toContainText(choice === 'approve' ? 'Aprobación registrada.' : 'Ese paso no se hará')
  if (choice === 'reject') {
    await expect(article).not.toContainText('No he podido terminar este encargo')
    await expect(article.getByRole('button', { name: 'Reintentar', exact: true })).toHaveCount(0)
  }
})

for (const goal of ['Cómpralo', 'Envía el correo', 'Crea una web y publícala']) {
  test('pide aprobación antes de preparar una acción externa: ' + goal, async ({ page, request }) => {
    const created = await createMission(request, goal + '. Caso ' + crypto.randomUUID())
    await waitForState(request, created.id, 'waiting')
    const approval = (await openMission(page, created)).getByRole('region', { name: 'Decisión pendiente' })
    await expect(approval).toContainText('Aquí solo puedo preparar el resultado para que tú completes la acción.')
    await expect(approval.getByRole('button', { name: 'Aprobar', exact: true })).toBeEnabled()
    await expect(approval.getByRole('button', { name: 'Todavía no', exact: true })).toBeEnabled()
  })
}

test('prepara un borrador y no simula entregarlo desde Outlook', async ({ page, request }) => {
  const mission = await createMission(request, 'Prepara un borrador de correo ' + crypto.randomUUID())
  await waitForState(request, mission.id, 'completed')
  const article = await openMission(page, mission)
  await expect(article).toContainText('Asunto:')
  await page.getByRole('textbox', { name: 'Pide lo que quieras' }).fill('Envíaselo desde mi Outlook')
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  await expect(article).toContainText('Outlook no está conectado a Nexo')
})

test('crea y confirma una rutina diaria pedida en el chat sin F2', async ({ page, request }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Crear rutina', exact: true })).toBeVisible()
  const title = 'Revisar ventas ' + crypto.randomUUID().slice(0, 8)
  const text = 'Recuérdame todos los días a las 9:00, ' + title
  await page.getByRole('textbox', { name: 'Pide lo que quieras' }).fill(text)
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  await expect(page.getByRole('switch', { name: title, exact: true })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('button', { name: 'Editar rutina: ' + title, exact: true }).click()
  await expect(page.getByText('Todos los días a las 09:00 se ejecutará esta rutina.')).toBeVisible()
  const routines = await (await request.get('/v1/routines')).json()
  expect(routines.find((rule: { title: string }) => rule.title === title)?.trigger.everyMinutes).toBe(1440)
})

test('Inicio móvil muestra un encargo terminado y deja acceder a la última rutina', async ({ page, request }, info) => {
  test.skip(info.project.name !== 'mobile', 'Inicio móvil')
  const mission = await createMission(request, 'Un encargo de hoy ' + crypto.randomUUID())
  await waitForState(request, mission.id, 'completed')
  await page.route('**/v1/timeline*', async route => {
    const detail = await (await request.get('/v1/missions/' + mission.id)).json()
    await route.fulfill({ json: { missions: [detail], nextCursor: null } })
  })
  await page.goto('/')
  const finished = page.getByRole('button', { name: new RegExp(mission.goal) })
  await expect(finished).toBeVisible()
  const create = page.getByRole('button', { name: 'Crear rutina', exact: true })
  await create.scrollIntoViewIfNeeded()
  await expect(create).toBeInViewport({ ratio: 1 })
  const routines = page.getByRole('region', { name: 'Rutinas', exact: true })
  await expect(routines.locator(':scope > :first-child').getByRole('switch')).toBeVisible()
  const nav = page.getByRole('navigation', { name: 'Navegación principal' }).filter({ visible: true })
  await expect(nav.getByRole('button', { name: /^Chat(?: \d+)?$/ })).toBeVisible()
  const lastRoutine = page.getByRole('switch').last()
  await page.locator('main').evaluate(node => { node.scrollTop = node.scrollHeight })
  await expect(lastRoutine).toBeInViewport({ ratio: 1 })
  expect((await lastRoutine.boundingBox())!.y + (await lastRoutine.boundingBox())!.height)
    .toBeLessThan((await nav.boundingBox())!.y)
})

test('muestra destinatario, asunto y mensaje antes de enviar un aviso', async ({ page }) => {
  await page.route('**/v1/agenda', route => route.fulfill({ json: { next: [], recent: [], pendingEmail: [
    { id: 'aviso', title: 'Resumen semanal', notice: 'Hay dos novedades.', delivery: { to: 'equipo@example.com', state: 'pending' } },
  ] } }))
  await page.goto('/chat')
  const preview = page.getByRole('region', { name: 'Correo por revisar' })
  await expect(preview).toContainText('Para: equipo@example.com')
  await expect(preview).toContainText('Asunto: Resumen semanal')
  await expect(preview).toContainText('Mensaje: Hay dos novedades.')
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

test('Ajustes abre una pantalla propia y permite volver a Inicio', async ({ page }, info) => {
  await page.goto('/')
  const settings = page.getByRole('region', { name: 'Tu equipo, en marcha' }).getByRole('button', { name: 'Ajustes', exact: true })
  await expect(settings).toHaveText('Ajustes')
  await expect(settings).toHaveAttribute('title', 'Ajustes')
  await expect(settings).toHaveCSS('cursor', 'pointer')
  await expect(settings.locator('svg')).toBeVisible()
  if (info.project.name === 'mobile') {
    const button = await settings.boundingBox()
    const greeting = await page.getByRole('heading', { level: 1 }).boundingBox()
    expect(button!.y + button!.height).toBeLessThanOrEqual(greeting!.y)
  }
  await settings.click()
  const heading = page.getByRole('heading', { name: 'Ajustes', exact: true })
  await expect(heading).toBeVisible()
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
    await page.screenshot({ path: shots + '/ajustes-26-noche-' + info.project.name + '.png', animations: 'disabled', fullPage: true })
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

test('Ajustes conserva la selección de modelo y Ver progreso muestra el modelo de la misión', async ({ page }) => {
  const opus = { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 · Vertex', provider: 'vertex', available: true }
  const gemini = { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', provider: 'vertex', available: true }
  let preference = { provider: 'vertex', vertexModel: opus.id }
  await page.route('**/v1/models', route => route.fulfill({ json: { default: opus.id, models: [
    opus, gemini, { id: 'claude', label: 'Claude (tu cuenta)', provider: 'claude', available: true },
    { id: 'test-hidden', label: 'Modelo no disponible', provider: 'vertex', available: false },
  ] } }))
  await page.route('**/v1/me/model', route => {
    if (route.request().method() === 'PATCH') preference = route.request().postDataJSON()
    return route.fulfill({ json: preference })
  })
  await page.goto('/chat?ajustes=1')
  const group = page.getByRole('group', { name: 'Conexión para tareas nuevas' })
  await expect(group.getByRole('button', { name: 'Vertex', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByText('Modelo Vertex · ' + opus.label, { exact: true }).click()
  await expect(page.getByRole('radio', { name: opus.label })).toBeChecked()
  await expect(page.getByRole('radio', { name: 'Modelo no disponible' })).toHaveCount(0)
  await page.getByRole('radio', { name: gemini.label }).click()
  await expect(page.getByText('Modelo Vertex · ' + gemini.label, { exact: true })).toBeVisible()
  await group.getByRole('button', { name: 'Suscripción Claude' }).click()
  await expect(group.getByRole('button', { name: 'Suscripción Claude' })).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(group.getByRole('button', { name: 'Suscripción Claude' })).toHaveAttribute('aria-pressed', 'true')
  await group.getByRole('button', { name: 'Vertex', exact: true }).click()
  await expect(page.getByText('Modelo Vertex · ' + gemini.label, { exact: true })).toBeVisible()

  const id = '8'.repeat(64)
  const mission = { id, goal: 'Compara dos alternativas', model: opus.id, state: 'completed',
    plan: [], steps: {}, decisions: [], chat: [], events: [] }
  await page.route('**/v1/missions/' + id, route => route.fulfill({ json: mission }))
  await page.goto('/chat?m=' + id)
  await page.getByText('Ver progreso', { exact: true }).click()
  await expect(page.getByText('Modelo: ' + opus.label, { exact: true })).toBeVisible()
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
    const nav = await page.getByRole('navigation', { name: 'Navegación principal' }).boundingBox()
    expect(nav!.width).toBe(232)
    expect(nav!.height).toBe(56)
    expect(nav!.y).toBe(766)
  }
  expect(await page.locator('body').evaluate(element => element.scrollWidth)).toBe(mobile ? 390 : 1440)
})
