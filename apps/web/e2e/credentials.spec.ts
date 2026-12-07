import { expect, test } from '@playwright/test'
import type { AttentionItem, MissionSummary } from '@nexo/contracts'

const origin = 'https://example.com'
const dummyValue = 'valor-ficticio-de-prueba'

test('Ajustes crea, edita y borra sin volver a mostrar la contraseña', async ({ page }) => {
  const id = crypto.randomUUID()
  let entry: { id: string; origin: string; label: string } | undefined
  await page.route('**/v1/attention?state=open', route => route.fulfill({ json: [] }))
  await page.route('**/v1/missions', route => route.fulfill({ json: { missions: [], nextCursor: null } }))
  await page.route('**/v1/me/credentials', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: entry ? [entry] : [] })
    expect(route.request().postDataJSON()).toEqual({ origin, label: 'Mi cuenta', password: dummyValue })
    entry = { id, origin, label: 'Mi cuenta' }
    return route.fulfill({ status: 201, json: entry })
  })
  await page.route('**/v1/me/credentials/' + id, route => {
    if (route.request().method() === 'DELETE') { entry = undefined; return route.fulfill({ status: 204 }) }
    expect(route.request().postDataJSON()).toEqual({ label: 'Cuenta de trabajo' })
    entry = { id, origin, label: 'Cuenta de trabajo' }
    return route.fulfill({ json: entry })
  })
  await page.goto('/chat?ajustes=1')
  await page.getByRole('button', { name: 'Añadir credencial' }).click()
  await page.getByLabel('Sitio HTTPS').fill(origin)
  await page.getByLabel('Etiqueta').fill('Mi cuenta')
  await page.getByLabel('Contraseña', { exact: true }).fill(dummyValue)
  await page.getByRole('button', { name: 'Guardar', exact: true }).click()
  await expect(page.getByLabel('Contraseña oculta')).toBeVisible()
  await page.getByRole('button', { name: 'Editar Mi cuenta' }).click()
  await expect(page.getByLabel('Contraseña', { exact: true })).toHaveValue('')
  await page.getByLabel('Etiqueta').fill('Cuenta de trabajo')
  await page.getByRole('button', { name: 'Guardar', exact: true }).click()
  await page.getByRole('button', { name: 'Borrar Cuenta de trabajo' }).click()
  await page.getByRole('button', { name: 'Sí, borrar' }).click()
  await expect(page.getByText('Todavía no has guardado ninguna credencial.')).toBeVisible()
})

for (const otp of [false, true]) test(otp ? 'la tarjeta de verificación envía el código solo al canal seguro'
  : 'la tarjeta envía solo la referencia guardada, nunca un mensaje al agente', async ({ page }) => {
  const id = 'a'.repeat(64), request = crypto.randomUUID(), entry = crypto.randomUUID()
  const mission: MissionSummary = { id, title: 'Iniciar sesión', state: 'waiting_user', attentionCount: 1, origin: 'user', createdAt: 1, updatedAt: 2 }
  const item: AttentionItem = { id: request, missionId: id, kind: 'credential', title: 'Necesito que autorices el inicio de sesión',
    credentialOrigin: origin, state: 'open', createdAt: 2, options: [], ...(otp ? { credentialField: 'otp' as const } : {}) }
  await page.route('**/v1/attention?state=open', route => route.fulfill({ json: [item] }))
  await page.route('**/v1/missions', route => route.fulfill({ json: { missions: [mission], nextCursor: null } }))
  await page.route('**/v1/missions/' + id, route => route.fulfill({ json: { ...mission, events: [
    { type: 'attention.requested', item, missionId: id, seq: 1, at: 2 },
  ] } }))
  const posts: { url: string; body: unknown }[] = []
  page.on('request', req => { if (req.method() === 'POST') posts.push({ url: new URL(req.url()).pathname, body: req.postDataJSON() }) })
  const path = '/v1/missions/' + id + '/browser/credentials/' + request
  await page.route('**' + path, route => route.fulfill({ json: route.request().method() === 'GET'
    ? { entries: [{ id: entry, label: 'Cuenta existente', origin }] } : {} }))
  await page.goto('/chat?m=' + id)
  const card = page.getByRole('region', { name: 'Solicitud segura de credencial' })
  await expect(card.getByText(origin)).toBeVisible()
  if (otp) {
    await expect(card.getByRole('combobox')).toHaveCount(0)
    await expect(card.getByText('Guardar en mi llavero')).toHaveCount(0)
    await card.getByLabel('Código de verificación').fill('654321')
  } else await card.getByRole('combobox', { name: 'Credencial', exact: true }).selectOption(entry)
  await expect(card.getByLabel('Contraseña', { exact: true })).toHaveCount(0)
  await card.getByRole('button', { name: 'Autorizar y enviar' }).click()
  await expect(card.getByText('Respuesta recibida.')).toBeVisible()
  expect(posts).toEqual([{ url: path, body: otp ? { kind: 'otp', otp: '654321' } : { kind: 'saved', id: entry } }])
})
