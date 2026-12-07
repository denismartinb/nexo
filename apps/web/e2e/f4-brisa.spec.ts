import { expect, test, type Locator } from '@playwright/test'
import { createMission, openMission, waitForState } from './helpers'

test('el cartel versiona cambios de propiedades y chat y exporta PNG y PDF', async ({ page, request }) => {
  const started = await request.post('/v1/missions', {
    data: { goal: 'Diseña un cartel para la inauguración', model: 'scripted', design: true },
    headers: { 'Idempotency-Key': crypto.randomUUID() },
  })
  expect(started.status()).toBe(202)
  const mission = await started.json()
  await waitForState(request, mission.id, 'completed')
  const article = await openMission(page, mission)
  if (test.info().project.name === 'desktop') {
    const agent = article.getByRole('progressbar').first().locator('..').locator('div')
    await expect(agent).toHaveCSS('flex-direction', 'row')
  } else {
    const hint = article.getByText('Toca para abrir el lienzo', { exact: true })
    await expect(hint).toBeVisible()
    await expect(hint).toHaveCSS('font-size', '12px')
  }
  await article.getByRole('button', { name: 'Abrir lienzo de diseño' }).click()
  const editor = page.getByRole('region', { name: 'Editor de diseño' })
  await editor.getByRole('button', { name: 'Preparar el cartel' }).click()
  const title = editor.getByRole('navigation', { name: 'Capas' }).getByRole('button', { name: 'Título', exact: true })
  const poster = editor.getByRole('group', { name: 'Vista del cartel' })
  const shape = editor.getByRole('navigation', { name: 'Capas' }).getByRole('button', { name: 'Forma', exact: true })
  await poster.getByRole('button', { name: 'Forma del cartel' }).click()
  await expect(shape).toHaveAttribute('aria-pressed', 'true')
  await editor.getByLabel('Más opciones del cartel').click()
  const versions = editor.getByLabel('Versión')
  await expect(versions).toHaveValue('1')
  await title.click()
  await expect(title).toHaveAttribute('aria-pressed', 'true')
  if (test.info().project.name === 'mobile') {
    const swatch = editor.getByRole('button', { name: 'Carbón' })
    await expect(swatch).toBeVisible()
    await expect(poster).toHaveCSS('width', '230px')
    await geometry(poster, [80, 257, 230, 312], '6px')
  } else {
    const panel = page.getByRole('region').filter({ has: editor })
    await expect(panel.getByRole('group', { name: 'Herramientas' }).locator('..')).toHaveCSS('column-gap', '6px')
    await geometry(panel, [540, 92, 876, 788], '28px')
    const grid = editor.locator('[class*="_layout_"]')
    await expect(grid).toHaveCSS('grid-template-columns', '170px 504px 200px')
    await geometry(poster, [838, 347.5, 250, 340], '6px')
    await panel.getByRole('button', { name: 'Seleccionar forma' }).click()
    await expect(shape).toHaveAttribute('aria-pressed', 'true')
    await panel.getByRole('button', { name: 'Seleccionar texto' }).click()
    await expect(title).toHaveAttribute('aria-pressed', 'true')
    await panel.getByRole('button', { name: 'Acercar' }).click()
    await expect.poll(async () => (await poster.boundingBox())?.width).toBeGreaterThan(250)
    await panel.getByRole('button', { name: 'Alejar' }).click()
    await expect(editor.getByText('Color de fondo', { exact: true }).and(editor.locator('span'))).toBeVisible()
  }
  await editor.getByRole('button', { name: 'Aumentar tamaño del título' }).click()
  await expect(versions).toHaveValue('2')
  await editor.getByLabel('Color de fondo').fill('#223344')
  await expect(versions).toHaveValue('3')
  await page.getByRole('button', { name: 'Cerrar lienzo' }).click()
  const composer = page.getByRole('form', { name: 'Responder a Nexo' })
  await composer.getByRole('textbox').fill('Cambia el fondo a rojo')
  await composer.getByRole('button', { name: 'Pedir' }).click()
  await expect(article.getByText('He guardado la versión 4 del cartel.')).toBeVisible()
  if (test.info().project.name === 'desktop') {
    const thumbnail = article.getByRole('img', { name: /Inauguración/ })
    await expect(thumbnail).toHaveCSS('width', '64px')
    await expect(thumbnail).toHaveCSS('height', '80px')
  }
  await article.getByRole('button', { name: 'Abrir lienzo de diseño' }).click()
  await editor.getByLabel('Más opciones del cartel').click()
  await expect(versions).toHaveValue('4')
  await expect(editor.getByLabel('Color de fondo')).toHaveValue('#bb0000')
  await versions.selectOption('3')
  await expect(editor.getByLabel('Color de fondo')).toHaveValue('#223344')
  for (const format of ['PNG', 'PDF']) {
    const [download] = await Promise.all([page.waitForEvent('download'), editor.getByRole('button', { name: 'Exportar ' + format }).click()])
    expect(download.suggestedFilename()).toBe('cartel-v3.' + format.toLowerCase())
    expect(await download.failure()).toBeNull()
  }
  const conflict = await request.post('/v1/missions/' + mission.id + '/design', { data: { version: 3, titleSize: 25 } })
  expect(conflict.status()).toBe(409)
})

test('Marco y Comentar guardan el anclaje y conservan la versión anterior al recargar', async ({ page, request }, info) => {
  const started = await request.post('/v1/missions', {
    data: { goal: 'Diseña un cartel para la inauguración', model: 'scripted', design: true },
    headers: { 'Idempotency-Key': crypto.randomUUID() },
  })
  expect(started.status()).toBe(202)
  const mission = await started.json()
  await waitForState(request, mission.id, 'completed')
  const article = await openMission(page, mission)
  const open = article.getByRole('button', { name: 'Abrir lienzo de diseño' })
  await open.click()
  const editor = page.getByRole('region', { name: 'Editor de diseño' })
  await editor.getByRole('button', { name: 'Preparar el cartel' }).click()
  const options = editor.getByLabel('Más opciones del cartel')
  const tools = info.project.name === 'mobile' ? editor : page.getByRole('group', { name: 'Herramientas' })
  if (info.project.name === 'mobile') await options.click()
  await tools.getByRole('button', { name: 'Marco', exact: true }).click()
  const versions = editor.getByLabel('Versión')
  if (info.project.name === 'mobile') await expect(versions).toHaveValue('2')
  const poster = editor.getByRole('group', { name: 'Vista del cartel' })
  const frame = poster.getByRole('img', { name: 'Marco 1' })
  await expect(frame).toBeVisible()
  await tools.getByRole('button', { name: 'Comentar', exact: true }).click()
  const form = editor.getByRole('form', { name: 'Nueva nota del cartel' })
  await form.getByRole('textbox', { name: 'Nota' }).fill('Revisar el título')
  const box = (await poster.boundingBox())!
  await page.mouse.click(box.x + box.width * 0.25, box.y + box.height * 0.65)
  await form.getByRole('button', { name: 'Guardar nota' }).click()
  await expect(form).not.toBeVisible()
  await page.reload()
  await expect(frame).toBeVisible()
  const pin = poster.getByLabel('Nota 1')
  await pin.click()
  await expect(poster.getByText('Revisar el título')).toBeVisible()
  const saved = (await (await request.get('/v1/missions/' + mission.id + '/design')).json()).revisions
  expect(saved[2].notes[0]).toMatchObject({ text: 'Revisar el título' })
  expect(saved[2].notes[0].x).toBeCloseTo(0.25, 2)
  expect(saved[2].notes[0].y).toBeCloseTo(0.65, 2)
  await options.click()
  await versions.selectOption('1')
  await expect(frame).toHaveCount(0)
  await expect(pin).toHaveCount(0)
  await expect(editor.getByRole('button', { name: 'Aumentar tamaño del título' })).toBeDisabled()
})

async function geometry(element: Locator, expected: [number, number, number, number], radius?: string) {
  await expect(element).toBeVisible()
  await expect.poll(() => element.evaluate((node, target) => {
    const { x, y, width, height } = node.getBoundingClientRect()
    return Math.max(...[x, y, width, height].map((value, index) => Math.abs(value - target[index])))
  }, expected)).toBeLessThanOrEqual(1)
  if (radius) await expect(element).toHaveCSS('border-radius', radius)
}

test('geometría Brisa del héroe y compositor, con movimiento reducido', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' })
  await page.clock.setFixedTime(new Date('2026-10-01T10:00:00Z'))
  await page.goto('/')
  const mobile = info.project.name === 'mobile'
  const hero = page.getByRole('region', { name: 'Tu equipo, en marcha' })
  await geometry(hero, mobile ? [10, 10, 370, 350] : [12, 12, 1416, 420], mobile ? '30px' : '28px')
  await expect(hero).toHaveCSS('background-color', 'rgb(234, 229, 221)')
  await expect(hero).toHaveCSS('background-size', '100% 100%, 7px 7px')
  const word = hero.locator('[class*="_word_"]')
  await expect(word).toHaveCSS('top', mobile ? '150px' : '90px')
  await expect(word).toHaveCSS('font-size', mobile ? '118px' : '244.8px')
  await expect(word).toHaveCSS('line-height', mobile ? '94.4px' : '195.84px')
  await expect(word).toHaveCSS('letter-spacing', mobile ? '-7.67px' : '-15.912px')
  const canvas = hero.locator('canvas[class*="_particles_"]')
  await expect(canvas).toHaveAttribute('width', mobile ? '370' : '1416')
  await expect(canvas).toHaveAttribute('height', mobile ? '350' : '420')
  const composer = page.getByRole('form', { name: 'Nuevo encargo' })
  await geometry(composer, mobile ? [18, 330, 354, 58] : [340, 400, 760, 68], '999px')
  await expect.poll(() => composer.getByRole('textbox').evaluate(input => getComputedStyle(input, '::placeholder').color)).toBe('rgb(117, 117, 117)')
  await expect(composer.locator('button[type=submit]')).toHaveCSS('height', mobile ? '44px' : '48px')
  const send = composer.getByRole('button', { name: 'Pedir' })
  await expect(send).toBeDisabled()
  await expect(send).toHaveCSS('opacity', '1')
  if (mobile) {
    await expect(composer.getByPlaceholder('Pide lo que quieras…', { exact: true })).toHaveValue('')
    await geometry(page.locator('[class*="_bottomNav_"]'), [79, 766, 232, 56], '999px')
  }
  await expect(page.getByRole('navigation', { name: 'Navegación principal' }).filter({ visible: true })).not.toContainText('Atención')
  await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0)
})

test('geometría Brisa de la cabecera, la columna con lienzo y la hoja móvil', async ({ page, request }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' })
  const mission = await createMission(request, 'Entrega corta para medir el lienzo F4')
  await waitForState(request, mission.id, 'completed')
  await page.route('**/v1/day', route => route.fulfill({ json: { missions: [], working: 12, pending: 0 } }))
  const article = await openMission(page, mission)
  const mobile = info.project.name === 'mobile'
  if (!mobile) {
    const header = page.locator('header').filter({ has: page.getByRole('heading', { name: mission.goal, exact: true }) })
    await geometry(header, [12, 12, 1416, 64], '20px')
    await expect(header.getByRole('button', { name: /^Nexo .* Inicio$/ })).toBeVisible()
    await expect(header.getByRole('button', { name: 'Ajustes', exact: true })).toHaveCount(0)
    await expect(header.getByRole('button', { name: 'Ver todos los chats' })).toBeVisible()
    await expect(page.getByRole('form', { name: 'Responder a Nexo' }).getByRole('textbox')).toHaveCSS('padding-inline-start', '2px')
    const send = page.getByRole('button', { name: 'Pedir', exact: true })
    await expect(send).toBeDisabled()
    await expect(send).toHaveCSS('background-color', 'rgb(20, 20, 20)')
    await expect(send).toHaveCSS('opacity', '1')
  }
  else {
    await geometry(page.locator('[class*="_chatBackdrop_"]'), [10, 10, 370, 66], '30px')
    await expect(page.getByRole('button', { name: /^Nexo .* Inicio$/ })).toContainText('Nexo')
    await expect(page.getByRole('button', { name: /^Nexo .* Inicio$/ })).toContainText('Trabajando en 12 tareas')
    await expect(page.getByRole('banner')).toHaveCSS('height', '68px')
    await expect(page.getByRole('button', { name: 'Ajustes', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Ver todos los chats' })).toBeVisible()
    await expect(page.getByPlaceholder('Pide otra cosa…', { exact: true })).toHaveValue('')
  }
  await article.getByRole('button', { name: 'Abrir documento' }).click()
  const panel = page.getByRole(mobile ? 'dialog' : 'region', { name: mission.goal, exact: true })
  await geometry(panel, mobile ? [0, 34, 390, 810] : [540, 92, 876, 788], mobile ? undefined : '28px')
  if (!mobile) await expect(page.getByRole('main').locator(':scope > div').first()).toHaveCSS('width', '500px')
})

test('la rutina abre configuración y conserva su historial separado del tema', async ({ page, request }) => {
  const mission = await createMission(request, 'Entrega semanal F4')
  const rule = { id: 'routine-e2e', title: 'Informe semanal', active: true, nextAt: 1_792_857_600_000,
    trigger: { kind: 'schedule', everyMinutes: 1440 }, action: { kind: 'mission', goal: 'Prepara el informe de la semana' } }
  const watch = { ...rule, id: 'watch-e2e', title: 'Tu web', trigger: { kind: 'monitor' } }
  const runs = [
    { id: 'run-routine', ruleId: rule.id, at: rule.nextAt, state: 'fired', missionId: mission.id },
    { id: 'run-monitor', ruleId: watch.id, at: rule.nextAt, state: 'fired', notice: 'Cambio detectado en la portada' },
  ]
  await page.route('**/v1/automations', route => route.fulfill({ json: [rule, watch] }))
  await page.route('**/v1/agenda', route => route.fulfill({ json: { next: [], recent: runs, pendingEmail: [] } }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Tu web', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Detalle del tema' })).toBeVisible()
  await expect(page.getByText('Cambio detectado en la portada', { exact: true })).toBeVisible()
  await page.goto('/')
  const toggle = page.getByRole('switch', { name: rule.title, exact: true })
  await expect(toggle).toHaveCSS('width', '46px')
  await expect(toggle).toHaveCSS('height', '28px')
  await expect(toggle.locator('span')).toHaveCSS('width', '22px')
  await page.getByRole('button', { name: rule.title, exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Editar rutina' })).toBeVisible()
  await page.getByRole('button', { name: 'Ver historial', exact: true }).click()
  const history = page.getByRole('region', { name: 'Historial de la rutina' })
  await expect(history).toBeVisible()
  await expect(history.getByText('Cambio detectado en la portada')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Ajustes', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Volver a Inicio', exact: true }).click()
  await expect(page).toHaveURL('/')
  await page.goForward()
  await expect(history).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL('/')
  await page.getByRole('button', { name: rule.title, exact: true }).click()
  await page.getByRole('button', { name: 'Ver historial', exact: true }).click()
  await history.getByRole('button', { name: 'Abrir en el chat' }).click()
  await expect(page).toHaveURL(new RegExp('m=' + mission.id))
  await expect(page.getByRole('button', { name: 'Volver a Inicio', exact: true })).toHaveCount(0)
  await page.goBack()
  await expect(history).toBeVisible()
})

test('la tarjeta del navegador usa la captura del stream y el lienzo la reutiliza', async ({ page, request }) => {
  const mission = await createMission(request, 'Revisar la página F4')
  await waitForState(request, mission.id, 'completed')
  const detail = await (await request.get('/v1/missions/' + mission.id)).json()
  const url = 'https://example.org/resultado'
  await page.route('**/v1/missions/' + mission.id, route => route.fulfill({ json: { ...detail, browserUrl: url } }))
  const jpeg = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9r8AAAAASUVORK5CYII='
  const frame = { revision: 2, phase: 'finished', title: 'Página de prueba', url, jpeg, effect: 'Resultado observado', fields: [], forms: [] }
  let streams = 0
  await page.route('**/v1/browser/' + mission.id + '/frames', route => {
    streams++
    return route.fulfill({ contentType: 'text/event-stream', body: 'event: frame\ndata: ' + JSON.stringify(frame) + '\n\n' })
  })
  await page.goto('/chat?m=' + mission.id)
  const browser = page.getByRole('region', { name: 'Navegador', exact: true })
  await expect(browser.getByText(url, { exact: true })).toBeVisible()
  await expect(browser.getByRole('img', { name: 'Captura del navegador: Página de prueba' })).toBeVisible()
  await expect(browser.getByText('Resultado observado', { exact: false })).toBeVisible()
  await browser.getByRole('button', { name: 'Abrir navegador' }).click()
  await expect(page.getByRole('region', { name: 'Navegador de la misión' }).getByRole('img')).toBeVisible()
  expect(streams).toBe(1)
})
