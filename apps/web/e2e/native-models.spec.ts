import { test, expect } from './f1-fixture'
import { expandSettings } from './v21-helpers'

// Desde R4 (v21/04), Ajustes vive en Perfil con desplegables cerrados: se abren como lo haría el usuario.
const catalog = {
  default: 'gemini-2.5-flash',
  models: [
    { id: 'claude', label: 'Claude (tu cuenta)', provider: 'claude', available: false },
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', provider: 'vertex', available: true },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', provider: 'vertex', available: true },
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 · Vertex', provider: 'vertex', available: true },
  ],
}

test.beforeEach(async ({ page }) => {
  // No vertexModel ni quality guardados: no convertir los defaults en persistencia.
  await page.route('**/v1/me/settings', route => route.fulfill({ json: { theme: 'light', provider: 'vertex' } }))
})

test('Native carga el catálogo solo al abrir Ajustes y reutiliza la caché al reabrir', async ({ page }) => {
  let reads = 0
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/v1/models', async route => { reads++; await pending; await route.fulfill({ json: catalog }) })
  const writes: string[] = []
  page.on('request', request => { if (request.url().endsWith('/v1/me/settings') && request.method() === 'PATCH') writes.push(request.postData() ?? '') })
  await page.goto('/')
  await expect(page.getByRole('region', { name: 'Tu día' })).toBeVisible()
  expect(reads).toBe(0)
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click()
  await expandSettings(page)
  const models = page.getByRole('group', { name: 'Modelo preferido', exact: true })
  await expect(models.getByRole('status')).toHaveText('Cargando los modelos disponibles…')
  await expect(models).toHaveAttribute('aria-busy', 'true')
  release()
  await expect(models.getByRole('radio', { name: /Claude Opus 5.5/ })).toBeChecked()
  await expect(models.getByText('· Predeterminado', { exact: true })).toBeVisible()
  await expect(models.getByRole('radio')).toHaveCount(1)
  await expect(models).toHaveAttribute('aria-busy', 'false')
  await page.getByRole('button', { name: 'Volver a Inicio', exact: true }).click()
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click()
  await expandSettings(page)
  await expect(models.getByRole('radio', { name: /Claude Opus 5.5/ })).toBeChecked()
  expect(reads).toBe(1)
  expect(writes).toEqual([])
})

test('Native anuncia fallo del catálogo, permite reintentar y nunca deja el grupo vacío', async ({ page }) => {
  let reads = 0
  await page.route('**/v1/models', route => ++reads === 1
    ? route.fulfill({ status: 503, json: { message: 'Catálogo temporalmente no disponible' } })
    : route.fulfill({ json: catalog }))
  await page.goto('/?ajustes')
  await expandSettings(page)
  const models = page.getByRole('group', { name: 'Modelo preferido', exact: true })
  await expect(models.getByRole('alert')).toContainText('No he podido cargar los modelos.')
  await models.getByRole('button', { name: 'Reintentar modelos' }).click()
  await expect(models.getByRole('radio', { name: /Claude Opus 5.5/ })).toBeChecked()
  expect(reads).toBe(2)
})

test('Native explica un catálogo vacío o incompatible y permite actualizarlo', async ({ page }) => {
  let reads = 0
  await page.route('**/v1/models', route => route.fulfill({ json: ++reads === 1 ? { ...catalog, models: catalog.models.filter(model => model.id !== 'claude-opus-5-5') } : catalog }))
  await page.goto('/?ajustes')
  await expandSettings(page)
  const models = page.getByRole('group', { name: 'Modelo preferido', exact: true })
  await expect(models.getByRole('status')).toHaveText(/No hay modelos Vertex compatibles disponibles/)
  await expect(models.getByRole('radio')).toHaveCount(0)
  await models.getByRole('button', { name: 'Actualizar modelos' }).click()
  await expect(models.getByRole('radio', { name: /Claude Opus 5.5/ })).toBeChecked()
})

test('Native respeta un modelo guardado y no lo sustituye por el predeterminado', async ({ page }) => {
  await page.route('**/v1/me/settings', route => route.fulfill({ json: { theme: 'light', provider: 'vertex', vertexModel: 'claude-haiku-5-5' } }))
  await page.route('**/v1/models', route => route.fulfill({ json: { ...catalog, models: [...catalog.models,
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 · Vertex', provider: 'vertex', available: true }] } }))
  await page.goto('/?ajustes')
  await expandSettings(page)
  const models = page.getByRole('group', { name: 'Modelo preferido', exact: true })
  await expect(models.getByRole('radio', { name: /Claude Haiku 5.5/ })).toBeChecked()
  await expect(models.getByRole('radio', { name: /Claude Opus 5.5/ })).not.toBeChecked()
  await expect(models.getByText('· Predeterminado', { exact: true })).toHaveCount(0)
})

for (const scenario of [
  { name: 'Vertex sin preferencias', saved: { provider: 'vertex' }, expected: 'Máxima' },
  { name: 'Rápida guardada', saved: { provider: 'vertex', quality: 'rapida' }, expected: 'Rápida' },
  { name: 'Máxima guardada', saved: { provider: 'vertex', quality: 'maxima' }, expected: 'Máxima' },
  { name: 'Haiku antes que calidad Máxima', saved: { provider: 'vertex', vertexModel: 'claude-haiku-5-5', quality: 'maxima' }, expected: 'Rápida' },
  { name: 'Opus antes que calidad Rápida', saved: { provider: 'vertex', vertexModel: 'claude-opus-5-5', quality: 'rapida' }, expected: 'Máxima' },
  { name: 'Claude personal sin calidad', saved: { provider: 'claude', vertexModel: 'claude-opus-5-5' }, expected: 'Equilibrada' },
  { name: 'Claude personal con calidad guardada', saved: { provider: 'claude', quality: 'rapida' }, expected: 'Rápida' },
]) {
  test(`Native refleja el resolver real: ${scenario.name}`, async ({ page }) => {
    await page.route('**/v1/me/settings', route => route.fulfill({ json: { theme: 'light', ...scenario.saved } }))
    await page.route('**/v1/models', route => route.fulfill({ json: catalog }))
    await page.goto('/?ajustes')
    await expandSettings(page)
    const quality = page.getByRole('group', { name: 'Calidad', exact: true })
    await expect(quality.getByRole('button', { name: scenario.expected, exact: true })).toHaveAttribute('aria-pressed', 'true')
  })
}

test('elegir Equilibrada en Native envía esa calidad explícitamente, sin guardar un modelo ficticio', async ({ page, api }) => {
  await page.route('**/v1/models', route => route.fulfill({ json: catalog }))
  await page.goto('/?ajustes')
  await expandSettings(page)
  const quality = page.getByRole('group', { name: 'Calidad', exact: true })
  await expect(quality.getByRole('button', { name: 'Máxima', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await quality.getByRole('button', { name: 'Equilibrada', exact: true }).click()
  await expect(quality.getByRole('button', { name: 'Equilibrada', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Volver a Inicio', exact: true }).click()
  const composer = page.getByRole('form', { name: 'Nuevo encargo' })
  await composer.getByLabel('Pide lo que quieras', { exact: true }).fill('Comprueba la calidad elegida')
  await composer.getByRole('button', { name: 'Pedir', exact: true }).click()
  await expect.poll(() => api.requests.find(request => request.method === 'POST' && request.path === '/v1/missions')?.body)
    .toEqual({ goal: 'Comprueba la calidad elegida', quality: 'equilibrada' })
})

for (const selected of ['rapida', 'maxima'] as const) {
  test(`Native conserva la elección local ${selected} al volver a abrir`, async ({ page }) => {
    await page.route('**/v1/models', route => route.fulfill({ json: catalog }))
    await page.goto('/?ajustes')
    await expandSettings(page)
    const choice = page.getByRole('group', { name: 'Calidad', exact: true }).getByRole('button', { name: selected === 'rapida' ? 'Rápida' : 'Máxima', exact: true })
    await choice.click()
    await expect(choice).toHaveAttribute('aria-pressed', 'true')
    await page.reload()
    await expandSettings(page)
    await expect(choice)
      .toHaveAttribute('aria-pressed', 'true')
  })
}

test('guardar otro modelo Native aplica su calidad y retira la elección local anterior', async ({ page }) => {
  const saved: Record<string, string> = { theme: 'light', provider: 'vertex' }
  const writes: unknown[] = []
  await page.route('**/v1/me/settings', async route => {
    if (route.request().method() === 'PATCH') {
      const input = route.request().postDataJSON()
      writes.push(input)
      Object.assign(saved, input)
    }
    await route.fulfill({ json: saved })
  })
  await page.route('**/v1/models', route => route.fulfill({ json: { ...catalog, models: [...catalog.models,
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 · Vertex', provider: 'vertex', available: true }] } }))
  await page.goto('/?ajustes')
  await expandSettings(page)
  const quality = page.getByRole('group', { name: 'Calidad', exact: true })
  await quality.getByRole('button', { name: 'Equilibrada', exact: true }).click()
  await expect(quality.getByRole('button', { name: 'Equilibrada', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('radio', { name: /Claude Haiku 5.5/ }).click()
  await expect(quality.getByRole('button', { name: 'Rápida', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(writes).toEqual([{ vertexModel: 'claude-haiku-5-5' }])
  await page.reload()
  await expandSettings(page)
  await expect(quality.getByRole('button', { name: 'Rápida', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('radio', { name: /Claude Haiku 5.5/ })).toBeChecked()
})

test('un PATCH rechazado conserva el modelo y la calidad local anteriores sin fingir guardado', async ({ page }) => {
  await page.route('**/v1/me/settings', route => route.request().method() === 'PATCH'
    ? route.fulfill({ status: 503, json: { message: 'No disponible' } })
    : route.fulfill({ json: { theme: 'light', provider: 'vertex', vertexModel: 'claude-opus-5-5' } }))
  await page.route('**/v1/models', route => route.fulfill({ json: { ...catalog, models: [...catalog.models,
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 · Vertex', provider: 'vertex', available: true }] } }))
  await page.goto('/?ajustes')
  await expandSettings(page)
  const quality = page.getByRole('group', { name: 'Calidad', exact: true })
  await quality.getByRole('button', { name: 'Equilibrada', exact: true }).click()
  await page.getByRole('radio', { name: /Claude Haiku 5.5/ }).click()
  await expect(page.getByRole('alert')).toHaveText('No se ha guardado el modelo. Vuelve a intentarlo.')
  await expect(page.getByRole('radio', { name: /Claude Opus 5.5/ })).toBeChecked()
  await expect(page.getByRole('radio', { name: /Claude Haiku 5.5/ })).not.toBeChecked()
  await expect(quality.getByRole('button', { name: 'Equilibrada', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expandSettings(page)
  await expect(page.getByRole('radio', { name: /Claude Opus 5.5/ })).toBeChecked()
  await expect(quality.getByRole('button', { name: 'Equilibrada', exact: true })).toHaveAttribute('aria-pressed', 'true')
})
