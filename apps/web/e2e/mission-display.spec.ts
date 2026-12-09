import { test, expect } from './f1-fixture'
import { openMission } from './helpers'
import type { AttentionItem } from '@nexo/contracts'

test('una rutina creada desde el hilo se puede pausar y editar sin salir', async ({ page, api }) => {
  const mission = api.seed('Vigila el precio del robot aspirador', 'running')
  const id = crypto.randomUUID()
  const instruction = 'Avísame si baja de 300 €'
  const rule = { id, title: 'Precio del robot', active: true, instruction, humanSchedule: 'Vigilar cada 1440 min',
    display: 'threshold', lastNotice: 'Bajó de 300 €',
    lastDisplay: { display: 'threshold', data: { value: '289 €', current: 289, threshold: 300, rule: 'Por debajo de 300 €' } },
    trigger: { kind: 'watch', url: 'https://example.com/precio', everyMinutes: 1440 },
    action: { kind: 'mission', goal: instruction } }
  let created = false
  await page.route(/\/v1\/(automations|routines)$/, route => route.fulfill({ json: created ? [rule] : [] }))
  await page.route('**/v1/automations/' + id + '/state', route => {
    rule.active = route.request().postDataJSON().active
    return route.fulfill({ json: rule })
  })
  await openMission(page, mission)
  await expect.poll(() => api.connected).toBe(1)
  created = true
  api.emit(mission, { type: 'thread.item', item: { kind: 'routine_card', id: 'watch-added', routineId: id } })
  const card = page.getByRole('article', { name: 'Precio del robot' })
  await expect(card.getByText('289 €', { exact: true })).toBeVisible()
  const toggle = card.getByRole('switch')
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await card.getByRole('button', { name: 'Editar rutina' }).click()
  const dialog = page.getByRole('dialog', { name: 'Editar rutina' })
  await expect(dialog.getByLabel('Página HTTPS')).toHaveValue(rule.trigger.url)
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(page).toHaveURL('/chat?m=' + mission.id)
})

test('Mientras no estabas se puede marcar como visto y no vuelve al recargar', async ({ page, api }) => {
  const mission = api.seed('Consulta el estado de mi solicitud', 'running')
  let seen = false
  await page.route('**/v1/missions/' + mission.id, async route => {
    const response = await route.fetch()
    const document = await response.json()
    await route.fulfill({ response, json: { ...document, ...(!seen ? { since: { missionId: mission.id, fromAt: 1,
      throughSeq: 2, items: [{ id: 'reply', text: 'Ha llegado una respuesta', at: 2, tone: 'ok' }] } } : {}) } })
  })
  await page.route('**/v1/missions/' + mission.id + '/seen', async route => {
    expect(route.request().postDataJSON()).toEqual({ throughSeq: 2 })
    seen = true
    await route.fulfill({ json: { lastSeenAt: 2 } })
  })
  await openMission(page, mission)
  const card = page.getByRole('region', { name: 'Mientras no estabas' })
  await expect(card.getByText('Ha llegado una respuesta')).toBeVisible()
  await card.getByRole('button', { name: 'Entendido' }).click()
  await expect(card).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('article', { name: mission.title })).toBeVisible()
  await expect(card).toHaveCount(0)
})

test('Aprobar todo envía solo las decisiones de conector que estaban visibles', async ({ page, api }) => {
  const mission = api.seed('Prepara los avisos del equipo', 'running')
  const makeItem = (id: string, body: string): AttentionItem => ({
    id, missionId: mission.id, kind: 'approval', state: 'open', createdAt: Date.now(),
    title: 'Enviar aviso ' + id,
    action: { verb: 'gmail.send', target: 'gmail', summary: 'Enviar aviso ' + id, risks: ['send'] },
    preview: { type: 'text', editable: false, content: JSON.stringify({ to: 'ana@example.org', body }) },
    options: [{ id: 'approve', label: 'Aprobar', style: 'primary' }, { id: 'reject', label: 'Rechazar', style: 'danger' }],
  })
  const publish = (item: AttentionItem) => {
    api.items.set(item.id, item)
    mission.state = 'waiting_user'
    api.emit(mission, { type: 'attention.requested', item })
  }
  publish(makeItem('effect-uno', '<a href="https://example.org">Aviso 1</a>'))
  const article = await openMission(page, mission)
  await expect(article.getByRole('button', { name: 'Aprobar', exact: true })).toBeEnabled()
  await expect(article.getByRole('button', { name: /Aprobar todo/ })).toHaveCount(0)
  await expect(article.getByRole('link', { name: 'Aviso 1' })).toHaveCount(0)
  await expect(article.getByText(/href.*example\.org/)).toBeVisible()
  await expect(article.getByRole('checkbox', { name: /Recordar/ })).toHaveCount(0)
  await expect.poll(() => api.connected).toBe(1)
  publish(makeItem('effect-dos', 'Aviso 2'))
  const batch = article.getByRole('button', { name: 'Aprobar todo (2)' })
  await expect(batch).toBeEnabled()
  await page.route('**/v1/attention/effect-uno/resolve', async route => {
    publish(makeItem('effect-tres', 'Aviso posterior'))
    await route.continue()
  })
  await batch.click()
  await expect.poll(() => api.requests.filter(entry => entry.method === 'POST' && entry.path.endsWith('/resolve'))
    .map(({ path, body }) => ({ path, body }))).toEqual([
    { path: '/v1/attention/effect-uno/resolve', body: { choice: 'approve' } },
    { path: '/v1/attention/effect-dos/resolve', body: { choice: 'approve' } },
  ])
  await expect(article.getByText(/Aviso posterior/)).toBeVisible()
})

test('Adjuntar desde la aclaración envía el archivo en el mismo hilo', async ({ page, api }) => {
  const mission = api.seed('Resume este PDF', 'waiting_user')
  mission.needsDocument = true
  api.emit(mission, { type: 'message.completed', messageId: 'document-missing', role: 'assistant',
    text: '¿Puedes adjuntar el documento o pegar aquí el texto que quieres que revise?' })
  await openMission(page, mission)
  await expect(page.getByRole('button', { name: 'Adjuntar archivos', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Abrir lienzo', exact: true })).toHaveCount(0)
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Adjuntar', exact: true }).click()
  await (await chooser).setFiles({ name: 'prueba.pdf', mimeType: 'application/pdf', buffer: Buffer.from('sintético') })
  await page.getByRole('button', { name: 'Pedir', exact: true }).click()
  await expect.poll(() => api.requests.find(entry => entry.method === 'POST' && entry.path === '/v1/missions/' + mission.id + '/messages')?.body)
    .toEqual({ text: 'Adjunto el documento.', attachments: [{ name: 'prueba.pdf', data: Buffer.from('sintético').toString('base64') }] })
})

test('la propuesta abre una ficha que recibe cambios sin salir de la misión', async ({ page, api }, info) => {
  const mission = api.seed('Prepara un viaje a Lisboa', 'running')
  const attentionId = 'ficha-start-' + mission.id + '-1'
  api.emit(mission, { type: 'mission.display', display: 'ficha', template: 'trip' })
  api.emit(mission, { type: 'ficha.proposed', proposal: { template: 'trip', title: 'Viaje a Lisboa', facts: ['19–23 dic', '2 personas'], capCents: 90000 } })
  api.emit(mission, { type: 'attention.requested', item: { missionId: mission.id, id: attentionId,
    kind: 'decision', title: '¿Empezamos?', state: 'open', createdAt: Date.now(), options: [{ id: 'start', label: 'Empezar', style: 'primary' }] } })
  const article = await openMission(page, mission)
  await expect(article.getByRole('button', { name: 'Empezar' })).toBeEnabled()
  // Prueba en dev19: los datos van en lista y las partes en texto, no como botones que no hacen nada.
  await expect(article.getByRole('listitem').filter({ hasText: '2 personas' })).toBeVisible()
  await expect(article.getByText('Voy a preparar: Vuelos, Hotel, Itinerario, Cena, Documentación.')).toBeVisible()
  await expect(article.getByRole('button', { name: 'Vuelos' })).toHaveCount(0)
  if (process.env.NEXO_V21_CAPTURES)
    await page.screenshot({ path: process.env.NEXO_V21_CAPTURES + '/ficha-propuesta-' + info.project.name + '.png', animations: 'disabled' })
  await expect.poll(() => api.connected).toBe(1)
  api.emit(mission, { type: 'attention.resolved', itemId: attentionId, resolution: { choice: 'start', by: 'user' } })
  api.emit(mission, { type: 'ficha.started' })
  await article.getByRole('button', { name: 'Ver ficha' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Viaje a Lisboa')
  const section = page.getByRole('article', { name: 'Hotel' })
  const gate = { missionId: mission.id, id: 'review-lisbon-hotel', stepId: 'hotel', kind: 'decision' as const, title: '¿Elijo este hotel?',
    state: 'open' as const, createdAt: Date.now(), options: [{ id: 'choose', label: 'Elegir hotel', style: 'primary' as const }] }
  api.items.set(gate.id, gate)
  api.emit(mission, { type: 'attention.requested', item: gate })
  await expect(page.getByRole('region', { name: 'Ficha del viaje' }).getByRole('article').first()).toHaveAccessibleName('Hotel')
  if (process.env.NEXO_V21_CAPTURES)
    await page.screenshot({ path: process.env.NEXO_V21_CAPTURES + '/ficha-espera-ok-' + info.project.name + '.png', animations: 'disabled' })
  await section.getByRole('button', { name: 'Elegir hotel' }).click()
  await expect(page.getByRole('region', { name: 'Ficha del viaje' }).getByRole('article').first()).toHaveAccessibleName('Vuelos')
  api.emit(mission, { type: 'section.updated', section: { key: 'hotel', state: 'done', body: { type: 'text', text: 'Hotel en Alfama' } } })
  await expect(section.getByText('Hotel en Alfama')).toBeVisible()
  await section.getByRole('button', { name: 'Cambiar hotel' }).click()
  await expect(page.getByRole('button', { name: 'Quitar contexto del plan' })).toContainText('Hotel')
  if (process.env.NEXO_V21_CAPTURES)
    await page.screenshot({ path: process.env.NEXO_V21_CAPTURES + '/ficha-en-marcha-' + info.project.name + '.png', animations: 'disabled' })
  await page.getByRole('button', { name: 'Conversación', exact: true }).click()
  await expect(article.getByRole('button', { name: 'Ver ficha' })).toBeVisible()
})

test('el plan se actualiza en su sitio y mantiene desplegado el paso', async ({ page, api }, info) => {
  const mission = api.seed('Prepara un viaje a Lisboa', 'running')
  api.emit(mission, { type: 'mission.display', display: 'plan', estimatedSeconds: 7200 })
  api.emit(mission, { type: 'plan.updated', status: 'proposed', steps: [
    { id: 'flights', title: 'Buscar vuelos', sub: 'Tú eliges uno', state: 'pending' },
    { id: 'hotel', title: 'Comparar hoteles en Alfama', state: 'pending' },
  ] })
  api.emit(mission, { type: 'attention.requested', item: { missionId: mission.id, id: 'plan-start-' + mission.id + '-1',
    kind: 'decision', title: '¿Empezamos con este plan?', state: 'open', createdAt: Date.now(),
    options: [{ id: 'start', label: 'Empezar', style: 'primary' }] } })
  const article = await openMission(page, mission)
  const proposal = article.getByRole('region', { name: 'Plan propuesto' })
  await expect(proposal.getByRole('button', { name: 'Empezar' })).toBeEnabled()
  if (process.env.NEXO_V21_CAPTURES)
    await page.screenshot({ path: process.env.NEXO_V21_CAPTURES + '/plan-propuesto-' + info.project.name + '.png', animations: 'disabled' })
  await proposal.getByRole('button', { name: 'Cambiar el plan' }).click()
  await expect(page.getByRole('button', { name: 'Quitar contexto del plan' })).toBeVisible()
  await expect.poll(() => api.connected).toBe(1)
  api.emit(mission, { type: 'attention.resolved', itemId: 'plan-start-' + mission.id + '-1', resolution: { choice: 'start', by: 'user' } })
  api.emit(mission, { type: 'plan.updated', status: 'running', steps: [
    { id: 'flights', title: 'Buscar vuelos', sub: 'Consultando horarios', state: 'active' },
    { id: 'hotel', title: 'Comparar hoteles en Alfama', state: 'pending' },
  ] })
  const plan = article.getByRole('region', { name: 'Plan', exact: true })
  await plan.getByRole('button', { name: /Buscar vuelos/ }).click()
  api.emit(mission, { type: 'plan.updated', status: 'running', steps: [
    { id: 'flights', title: 'Buscar vuelos', detail: 'Mejor hasta ahora: TAP, 118 €', state: 'waiting_user' },
    { id: 'hotel', title: 'Comparar hoteles en Alfama', state: 'done' },
  ] })
  await expect(plan.getByText('Mejor hasta ahora: TAP, 118 €')).toBeVisible()
  await expect(plan.getByText('1 de 2')).toBeVisible()
  await expect(article.getByRole('region', { name: /^Plan/ })).toHaveCount(1)
  if (process.env.NEXO_V21_CAPTURES)
    await page.screenshot({ path: process.env.NEXO_V21_CAPTURES + '/plan-en-marcha-' + info.project.name + '.png', animations: 'disabled' })
})

test('la línea viva se actualiza en su sitio y deja ver los pasos al plegarse', async ({ page, api }, info) => {
  const mission = api.seed('Revisa mis correos de hoy', 'running')
  api.emit(mission, { type: 'mission.display', display: 'line' })
  api.emit(mission, { type: 'line.updated', line: { phrase: 'Leyendo los correos de hoy…', done: false, steps: [] } })
  const article = await openMission(page, mission)
  await expect(article.getByText('Leyendo los correos de hoy…')).toBeVisible()
  await expect(article.getByText('Ver progreso')).toHaveCount(0)
  await expect.poll(() => api.connected).toBe(1)
  api.emit(mission, { type: 'line.updated', line: { phrase: 'Correos revisados', summary: 'Revisé tus correos',
    done: true, steps: [{ title: 'Encontré seis hilos nuevos', sub: 'Dos necesitan respuesta' }] } })
  const line = article.getByText(/Revisé tus correos · \d+ s/)
  await expect(line).toHaveCount(1)
  await expect(article.getByText('Encontré seis hilos nuevos')).toBeHidden()
  await line.click()
  await expect(article.getByText('Encontré seis hilos nuevos')).toBeVisible()
  if (info.project.name === 'mobile' && process.env.NEXO_V21_CAPTURES)
    await page.screenshot({ path: process.env.NEXO_V21_CAPTURES + '/linea-viva.png', animations: 'disabled' })
})

test('una salida aparece en el hilo y prepara una acción sin darla por aprobada', async ({ page, api }, info) => {
  const mission = api.seed('Prepara un correo', 'completed')
  api.emit(mission, { type: 'thread.item', item: { kind: 'output', id: 'draft', at: Date.now(),
    component: 'email', props: { title: 'Borrador del correo', to: 'ana@example.com', subject: 'Agenda', body: 'Hola, Ana.' } } })
  const article = await openMission(page, mission)
  const card = article.getByRole('region', { name: 'Borrador del correo' })
  await expect(card.getByText('ana@example.com')).toBeVisible()
  await card.getByLabel('Asunto').fill('Agenda revisada')
  if (info.project.name === 'mobile' && process.env.NEXO_V21_CAPTURES)
    await page.screenshot({ path: process.env.NEXO_V21_CAPTURES + '/salida-correo.png', animations: 'disabled' })
  const pending = page.waitForRequest(request => request.url().endsWith('/messages') && request.method() === 'POST')
  await card.getByRole('button', { name: 'Enviar · necesita tu OK' }).click()
  const request = await pending
  expect(request.headers()['idempotency-key']).toBeTruthy()
  expect(request.postDataJSON().text).toContain('pídeme aprobación antes de ejecutarla')
  expect(request.postDataJSON().text).toContain('Agenda revisada')
})
