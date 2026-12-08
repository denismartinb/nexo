// P15 · Inicio con `router.live`: el enrutador decide y la web lo aplica con un chip o una hoja (E-H1…E-H4, E-H6).
// La API es la de pruebas (f1-fixture); `/v1/route`, las banderas y las rutinas se simulan aquí para fijar la decisión.
import type { Page, Request } from '@playwright/test'
import { test, expect } from './f1-fixture'
import { accessible } from './helpers'

type Reply = { decision: Record<string, unknown>; targets?: { id: string; kind: 'mission' | 'routine'; title: string }[]; outcome?: string }

async function live(page: Page, reply: (text: string) => Reply) {
  const routed: string[] = []
  await page.route('**/v1/me/flags', route => route.fulfill({ json: { flags: [{ name: 'router.live', mode: 'on' }, { name: 'router.shadow', mode: 'shadow' }] } }))
  await page.route('**/v1/route', route => {
    const text = route.request().postDataJSON().text as string
    routed.push(text)
    return route.fulfill({ json: { apply: true, outcome: 'matched', profile: { source: 'model' }, targets: [], ...reply(text) } })
  })
  return routed
}
const composer = (page: Page) => page.getByLabel('Pide lo que quieras', { exact: true })
async function ask(page: Page, text: string) {
  await composer(page).fill(text)
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
}
const posts = (api: { requests: { method: string; path: string; body?: unknown }[] }, path: RegExp) =>
  api.requests.filter(r => r.method === 'POST' && path.test(r.path))

test('E-H1 y E-H2: «Y si somos 4?» sigue en la misión con el chip; «Es otra cosa» la mueve a una nueva', async ({ page, api }) => {
  const hotels = api.seed('Busca hoteles en el centro de Oviedo del 12 al 16 para 3 personas')
  await live(page, () => ({ decision: { kind: 'continue', id: hotels.id, score: 0.9, why: '' },
    targets: [{ id: hotels.id, kind: 'mission', title: 'Hoteles en Oviedo' }] }))
  await page.goto('/')
  await ask(page, 'Y si somos 4?')
  await expect(page).toHaveURL(new RegExp('/chat\\?m=' + hotels.id + '$'))
  const chip = page.locator('[data-route="continue"]')
  await expect(chip).toContainText('Sigo en «Hoteles en Oviedo»')
  await expect(chip.locator('xpath=..')).toHaveAttribute('aria-live', 'polite')
  const article = page.locator('#mission-' + hotels.id)
  await expect(article).toContainText('Y si somos 4?')
  // Una sola misión, dos turnos: no se creó ninguna otra.
  expect(posts(api, /^\/v1\/missions$/)).toHaveLength(0)
  expect(posts(api, new RegExp('^/v1/missions/' + hotels.id + '/messages$'))).toHaveLength(1)
  // Sin temporizador: el chip sigue ahí.
  await page.waitForTimeout(3_000)
  await expect(chip).toBeVisible()
  await accessible(page)

  await chip.getByRole('button', { name: 'Es otra cosa', exact: true }).click()
  await expect(page).not.toHaveURL(new RegExp('m=' + hotels.id))
  await expect(page.locator('[data-route="moved"]')).toContainText('Lo he abierto como misión nueva.')
  const moved = posts(api, /\/elsewhere$/)
  expect(moved).toHaveLength(1)
  const fresh = page.getByRole('article', { name: 'Y si somos 4?', exact: true })
  await expect(fresh).toBeVisible()
  // La original no conserva el turno.
  await page.goto('/chat?m=' + hotels.id)
  await expect(page.locator('#mission-' + hotels.id)).toContainText('Respuesta del proveedor de pruebas')
  await expect(page.locator('#mission-' + hotels.id)).not.toContainText('Y si somos 4?')
})

test('E-H3: texto dudoso ⇒ hoja con las opciones, sin temporizador; elegir y desempatar', async ({ page, api }) => {
  const hotels = api.seed('Busca hoteles en Oviedo del 12 al 16')
  const trip = api.seed('Organiza el viaje a Lisboa en marzo')
  const routed = await live(page, () => ({ decision: { kind: 'ask', why: '', candidates: [{ id: hotels.id, kind: 'mission', score: 0.5 }, { id: trip.id, kind: 'mission', score: 0.45 }] },
    targets: [{ id: hotels.id, kind: 'mission', title: 'Hoteles en Oviedo' }, { id: trip.id, kind: 'mission', title: 'Viaje a Lisboa' }] }))
  await page.goto('/')
  await ask(page, 'Busca vuelos de Madrid a Oviedo el 12')
  const sheet = page.getByRole('group', { name: '¿Lo añado a algo que ya tienes?' })
  await expect(sheet).toBeVisible()
  await expect(sheet.locator('xpath=..')).toHaveAttribute('aria-live', 'polite')
  await expect(sheet.getByRole('button')).toHaveText(['Hoteles en Oviedo', 'Viaje a Lisboa', 'Nueva misión'])
  await page.waitForTimeout(3_000)
  await expect(sheet).toBeVisible()
  await accessible(page)
  await expect(composer(page)).toHaveValue('Busca vuelos de Madrid a Oviedo el 12')
  expect(posts(api, /^\/v1\/missions/)).toHaveLength(0)
  // Por encima del compositor (y por tanto del teclado, que lo empuja).
  const [sheetBox, composerBox] = await Promise.all([sheet.boundingBox(), page.getByRole('form', { name: 'Nuevo encargo' }).boundingBox()])
  expect(sheetBox!.y + sheetBox!.height).toBeLessThanOrEqual(composerBox!.y + 1)

  // Elegir una opción: el mensaje va a esa misión.
  await sheet.getByRole('button', { name: 'Viaje a Lisboa', exact: true }).click()
  await expect(page).toHaveURL(new RegExp('m=' + trip.id))
  await expect(page.locator('[data-route="continue"]')).toContainText('Sigo en «Viaje a Lisboa»')
  expect(posts(api, new RegExp('^/v1/missions/' + trip.id + '/messages$'))).toHaveLength(1)

  // «Nueva misión».
  await page.goto('/')
  await ask(page, 'Busca vuelos de Madrid a Oviedo el 13')
  await sheet.getByRole('button', { name: 'Nueva misión', exact: true }).click()
  await expect(page.getByRole('article', { name: 'Busca vuelos de Madrid a Oviedo el 13', exact: true })).toBeVisible()

  // Sin elegir: volver a enviar lo mismo desempata en misión nueva, sin volver a preguntar.
  await page.goto('/')
  await ask(page, 'Busca vuelos de Madrid a Oviedo el 14')
  await expect(sheet).toBeVisible()
  const asked = routed.length
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  await expect(page.getByRole('article', { name: 'Busca vuelos de Madrid a Oviedo el 14', exact: true })).toBeVisible()
  expect(routed.length).toBe(asked)
})

test('E-H4: Inicio sin misiones ⇒ misión nueva, sin chip ni hoja', async ({ page, api }) => {
  await live(page, () => ({ decision: { kind: 'new', why: '' }, outcome: 'no_candidates' }))
  await page.goto('/')
  await ask(page, 'Dame una receta de lentejas para 4 personas')
  await expect(page.getByRole('article', { name: 'Dame una receta de lentejas para 4 personas', exact: true })).toBeVisible()
  await expect(page.locator('[data-route]')).toHaveCount(0)
  expect(posts(api, /^\/v1\/missions$/)).toHaveLength(1)
})

test('E-H6: «Cambia la hora del informe a las 7» cambia la rutina con su chip; «Es otra cosa» la deja como estaba', async ({ page, api }) => {
  let rule = { id: 'informe', title: 'Informe de rendimiento diario', instruction: 'Mide el rendimiento de mi web y mándame el informe.',
    active: true, nextAt: null, timezone: 'Europe/Madrid', trigger: { kind: 'cron', expression: '0 9 * * *' },
    action: { kind: 'mission', goal: 'Mide el rendimiento de mi web y mándame el informe.' } }
  const patches: unknown[] = []
  await page.route('**/v1/automations', route => route.fulfill({ json: [rule] }))
  await page.route('**/v1/routines', route => route.fulfill({ json: [rule] }))
  await page.route('**/v1/routines/informe/preview', route => route.fulfill({ json: { title: rule.title, instruction: rule.instruction, timezone: rule.timezone,
    trigger: { kind: 'cron', expression: '0 7 * * *' } } }))
  await page.route('**/v1/routines/informe', route => {
    const body = route.request().postDataJSON()
    patches.push(body)
    rule = { ...rule, ...body }
    return route.fulfill({ json: rule })
  })
  await live(page, () => ({ decision: { kind: 'routine_edit', id: 'informe', score: 0.8, why: '' },
    targets: [{ id: 'informe', kind: 'routine', title: 'Informe de rendimiento diario' }] }))
  await page.goto('/')
  await ask(page, 'Cambia la hora del informe a las 7')
  const chip = page.locator('[data-route="routine"]')
  await expect(chip).toContainText('Cambio la rutina «Informe de rendimiento diario»')
  expect(patches).toHaveLength(1)
  expect(patches[0]).toMatchObject({ trigger: { kind: 'cron', expression: '0 7 * * *' } })
  expect(posts(api, /^\/v1\/missions/)).toHaveLength(0)
  await page.waitForTimeout(2_000)
  await expect(chip).toBeVisible()

  await chip.getByRole('button', { name: 'Es otra cosa', exact: true }).click()
  await expect(page.getByRole('article', { name: 'Cambia la hora del informe a las 7', exact: true })).toBeVisible()
  expect(patches).toHaveLength(2)
  expect(patches[1]).toMatchObject({ trigger: { kind: 'cron', expression: '0 9 * * *' }, instruction: rule.instruction })
})

test('E-H6: una respuesta corta a una pregunta abierta va a esa misión', async ({ page, api }) => {
  const dinner = api.seed('Reserva mesa para cenar el sábado', 'waiting_user')
  await live(page, () => ({ decision: { kind: 'answer_pending', id: dinner.id, why: '' },
    targets: [{ id: dinner.id, kind: 'mission', title: 'Cena del sábado' }] }))
  await page.goto('/')
  const answered = page.waitForRequest((request: Request) => request.method() === 'POST' && request.url().endsWith('/v1/missions/' + dinner.id + '/messages'))
  await ask(page, 'A las 21:30')
  expect((await answered).postDataJSON()).toEqual({ text: 'A las 21:30' })
  await expect(page).toHaveURL(new RegExp('m=' + dinner.id))
  await expect(page.locator('[data-route="answer"]')).toContainText('Respondo en «Cena del sábado»')
  expect(posts(api, /^\/v1\/missions$/)).toHaveLength(0)
})
