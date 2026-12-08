import { createServer, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import type { AttentionItem, MissionEvent, MissionSummary, UserStreamEvent } from '@nexo/contracts'
import { accessible } from './helpers'
import { expandSettings } from './v21-helpers'

const now = Date.now()
const missions: MissionSummary[] = ['Comparar opciones', 'Preparar un correo', 'Revisar el calendario'].map((title, i) => ({
  id: 'mission-' + (i + 1), title, state: 'running', origin: 'user', attentionCount: 0, createdAt: now + i, updatedAt: now + i,
}))
const correction = 'Céntrate solo en opciones gratuitas.'
const item: AttentionItem = {
  id: 'approve-mail', missionId: missions[1].id, kind: 'approval', title: '¿Envío este correo a Ana?',
  action: { verb: 'Enviar correo', target: 'ana@example.com', summary: 'Enviar a Ana el correo con asunto «Reunión del jueves».', risks: ['send'] },
  preview: { type: 'text', content: 'Hola Ana, ¿puedes el jueves a las 10?', editable: true },
  options: [{ id: 'reject', label: 'Todavía no', style: 'secondary' }, { id: 'approve', label: 'Enviar', style: 'primary' }],
  state: 'open', createdAt: now + 5,
}
type Payload = MissionEvent extends infer Event ? Event extends MissionEvent ? Omit<Event, 'at' | 'seq' | 'missionId'> : never : never

async function fixture(baseURL: string) {
  const streams = new Set<ServerResponse>()
  const requests: { method?: string; path: string; body?: unknown; idempotency?: string }[] = []
  const events: MissionEvent[] = []
  let open = false
  let cursor = 0
  let connections = 0
  function push(event: MissionEvent | UserStreamEvent) {
    for (const stream of streams) stream.write(`id: ${++cursor}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
  }
  function emit(missionId: string, payload: Payload) {
    const event = { ...payload, missionId, seq: events.length + 1, at: Date.now() + 20 } as MissionEvent
    events.push(event)
    push(event)
  }
  function ask() {
    open = true
    emit(item.missionId, { type: 'attention.requested', item })
    emit(item.missionId, { type: 'usage.updated', usage: { inputTokens: 40, outputTokens: 3, cachedTokens: 0, costCents: 18, budgetCents: 100 } })
    push({ type: 'counters', attentionOpen: 1, running: 2, routinesActive: 0 })
  }
  const server = createServer(async (req, res) => {
    const path = req.url!
    if (!path.startsWith('/v1/')) {
      const response = await fetch(new URL(path, baseURL))
      const headers = Object.fromEntries(response.headers)
      delete headers['content-length']
      delete headers['content-encoding']
      res.writeHead(response.status, headers)
      res.end(Buffer.from(await response.arrayBuffer()))
      return
    }
    const log: (typeof requests)[number] = { method: req.method, path }
    requests.push(log)
    if (req.method === 'POST') {
      let raw = ''
      for await (const chunk of req) raw += chunk
      log.body = JSON.parse(raw)
      if (req.headers['idempotency-key']) log.idempotency = String(req.headers['idempotency-key'])
    }
    const body = log.body as { goal?: string; text?: string; edit?: string; action?: string } | undefined
    const json = (data: unknown, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
    const id = missions.find(mission => path.startsWith('/v1/missions/' + mission.id))?.id
    if (path === '/v1/stream') {
      connections++
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
      res.write(': listo\n\n')
      streams.add(res)
      res.on('close', () => streams.delete(res))
      push({ type: 'counters', attentionOpen: 0, running: 3, routinesActive: 0 })
    } else if (path === '/v1/health') json({ service: 'nexo', ownerAccess: false })
    else if (path === '/v1/me/settings') json({ theme: 'light' })
    else if (path === '/v1/automations') json([])
    else if (path === '/v1/agenda') json({ pendingEmail: [] })
    else if (path === '/v1/missions' && req.method === 'POST') {
      json({ id: 'new-mission' }, 202)
      push({ type: 'mission.summary', mission: { ...missions[0], id: 'new-mission', title: body!.goal!, state: 'queued' } })
    } else if (path === '/v1/missions') json({ missions, nextCursor: null })
    else if (path === '/v1/missions/new-mission') json({ ...missions[0], id: 'new-mission', title: 'Un encargo nuevo', state: 'queued', events: [] })
    else if (id && path === '/v1/missions/' + id + '/artifacts') json([])
    else if (path === '/v1/missions/' + id) json({ ...missions.find(mission => mission.id === id), events: events.filter(event => event.missionId === id) })
    else if (path === '/v1/attention?state=open') json(open ? [item] : [])
    else if (path === '/v1/attention/' + item.id + '/resolve') {
      open = false
      emit(item.missionId, { type: 'attention.resolved', itemId: item.id, resolution: { choice: 'approve', edit: body!.edit, by: 'user' } })
      emit(item.missionId, { type: 'tool.completed', toolUseId: 'send', tool: 'scripted.send', ok: true, summary: body!.edit! })
      emit(item.missionId, { type: 'message.completed', messageId: 'sent', role: 'assistant', text: 'Texto enviado: ' + body!.edit })
      json({ ...item, state: 'resolved' })
    } else if (id && path.endsWith('/messages')) {
      emit(id, { type: 'message.completed', messageId: 'correction', role: 'user', text: body!.text! })
      emit(id, { type: 'plan.updated', steps: [{ id: 'free', title: 'Revisar opciones gratuitas', state: 'active' }] })
      json({ text: body!.text }, 202)
    } else if (id && path.endsWith('/control')) {
      if (body?.action === 'pause') emit(id, { type: 'mission.paused', reason: 'user' })
      if (body?.action === 'resume') emit(id, { type: 'mission.resumed' })
      if (body?.action === 'cancel') emit(id, { type: 'mission.cancelled' })
      json({ id })
    } else json({ message: 'Ruta no implementada por la prueba' }, 404)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Falta la dirección de la API de prueba')
  return {
    url: 'http://127.0.0.1:' + address.port, requests, emit, ask, events,
    get connections() { return connections }, get connected() { return streams.size },
    close() { server.closeAllConnections(); return new Promise<void>(resolve => server.close(() => resolve())) },
  }
}

test('tres misiones activas comparten un SSE sin peticiones periódicas y reciben correcciones en vivo', async ({ page, baseURL }, info) => {
  const api = await fixture(baseURL!)
  try {
    await page.goto(api.url)
    await expect(page.getByText('Trabajando en 3 tareas', { exact: true }).first()).toBeAttached()
    await page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name: 'Misiones', exact: true }).click()
    const list = page.getByRole('region', { name: 'Misiones' })
    await expect(list.getByRole('listitem').getByRole('button', { name: /En curso/ })).toHaveCount(3)
    await list.getByRole('button', { name: /^Comparar opciones/ }).click()
    await expect(page.getByRole('article', { name: missions[0].title })).toBeVisible()
    await expect.poll(() => api.connected).toBe(1)
    const connections = api.connections
    const requests = api.requests.length
    await page.clock.install()
    await page.clock.runFor(11_000)
    expect(api.connections).toBe(connections)
    expect(api.requests.slice(requests)).toEqual([])
    expect(api.requests.filter(request => request.path === '/v1/stream')).toHaveLength(1)
    api.emit(missions[0].id, { type: 'status.changed', phrase: 'Comparando los resultados' })
    const article = page.getByRole('article', { name: missions[0].title })
    await expect(article.getByRole('status').filter({ hasText: /^Comparando los resultados$/ })).toBeVisible()
    await page.getByLabel('Pide lo que quieras', { exact: true }).fill(correction)
    await page.getByRole('button', { name: 'Pedir', exact: true }).click()
    await expect(article.getByText(correction, { exact: true })).toBeVisible()
    await article.getByText('Ver progreso').click()
    await expect(article.getByText('Revisar opciones gratuitas', { exact: true })).toBeVisible()
    await article.getByRole('button', { name: 'Pausar', exact: true }).click()
    await expect(article.getByRole('button', { name: 'Reanudar', exact: true })).toBeVisible()
    await article.getByRole('button', { name: 'Reanudar', exact: true }).click()
    await article.getByRole('button', { name: 'Cancelar tarea', exact: true }).click()
    await expect(article.getByText('Tarea cancelada.')).toBeVisible()
    expect(api.requests.slice(requests)).toEqual([
      { method: 'POST', path: '/v1/missions/mission-1/messages', body: { text: correction }, idempotency: expect.any(String) },
      ...['pause', 'resume', 'cancel'].map(action => ({ method: 'POST', path: '/v1/missions/mission-1/control', body: { action } })),
    ])
  } finally { await api.close() }
})

test('runner conserva las réplicas antiguas sin permitir modificaciones', async ({ page, baseURL }) => {
  const api = await fixture(baseURL!)
  const id = 'c'.repeat(64)
  try {
    await page.route('**/v1/missions/' + id, route => route.fulfill({ json: {
      id, goal: 'Un encargo anterior', state: 'completed', readOnly: true, events: [],
      chat: [{ role: 'assistant', text: 'Tu réplica anterior sigue disponible.' }], plan: [], steps: {}, decisions: [],
    } }))
    await page.goto(api.url + '/chat?m=' + id)
    const chat = page.getByRole('article', { name: 'Un encargo anterior' })
    await expect(chat.getByText('Tu réplica anterior sigue disponible.')).toBeVisible()
    await expect(page.getByRole('textbox')).toHaveCount(0)
    await expect(chat.getByRole('button', { name: 'Responder' })).toHaveCount(0)
  } finally { await api.close() }
})

test('P05: una misión del motor anterior se sigue como misión nueva con un solo clic', async ({ page, baseURL }) => {
  const api = await fixture(baseURL!)
  const id = 'e'.repeat(64)
  const continued: string[] = []
  try {
    await page.route('**/v1/missions/' + id, route => route.fulfill({ json: {
      id, goal: 'Resume la reunión de ayer', state: 'completed', readOnly: true, continueAsNew: true, events: [],
      chat: [{ role: 'assistant', text: 'Resumen anterior.' }], plan: [], steps: {}, decisions: [],
    } }))
    await page.route('**/v1/missions/' + id + '/continue', route => {
      continued.push(route.request().method())
      return route.fulfill({ status: 202, json: { id: 'mission-1', title: 'Resume la reunión de ayer', state: 'queued' } })
    })
    await page.goto(api.url + '/chat?m=' + id)
    const chat = page.getByRole('article', { name: 'Resume la reunión de ayer' })
    const notice = chat.getByRole('region', { name: 'Misión anterior' })
    await expect(notice).toContainText('ya no admite cambios')
    await expect(page.getByRole('textbox')).toHaveCount(0)
    await accessible(page)
    await notice.getByRole('button', { name: 'Continuar como misión nueva' }).click()
    await expect(page).toHaveURL(/\/chat\?m=mission-1$/)
    expect(continued).toEqual(['POST'])
  } finally { await api.close() }
})

test('runner recibe los adjuntos en el DTO F2 al crear el encargo', async ({ page, baseURL }) => {
  const api = await fixture(baseURL!)
  try {
    await page.goto(api.url)
    const goal = 'Resume los resultados adjuntos'
    await expect(page.getByRole('button', { name: 'Adjuntar archivos' })).toBeVisible()
    await page.locator('input[type=file]').setInputFiles([
      { name: 'ventas.csv', mimeType: 'text/csv', buffer: Buffer.from('mes,total\nenero,120') },
      { name: 'notas.txt', mimeType: 'text/plain', buffer: Buffer.from('Cifras provisionales') },
    ])
    await page.getByRole('textbox', { name: 'Pide lo que quieras' }).fill(goal)
    await page.getByRole('button', { name: 'Pedir', exact: true }).click()
    await expect(page).toHaveURL(/\/chat\?m=new-mission/)
    const created = api.requests.filter(request => request.path === '/v1/missions' && request.method === 'POST')
    expect(created).toHaveLength(1)
    expect(created[0].body).toEqual({ goal, quality: 'maxima', attachments: [
      { name: 'ventas.csv', data: Buffer.from('mes,total\nenero,120').toString('base64') },
      { name: 'notas.txt', data: Buffer.from('Cifras provisionales').toString('base64') },
    ] })
    expect(created[0].idempotency).toBeTruthy()
  } finally { await api.close() }
})

test('en runner una misión legacy se actualiza tras responder y cancelar sin otro SSE', async ({ page, baseURL }) => {
  const api = await fixture(baseURL!)
  const id = 'b'.repeat(64)
  const path = '/v1/missions/' + id
  const goal = 'Un encargo legacy editable'
  const reply = 'Incluye el resumen semanal.'
  const answer = 'Ya está incluido el resumen semanal.'
  let sent = false, cancelled = false, afterReply = 0
  try {
    await page.route('**' + path + '/chat', async route => {
      expect(route.request().postDataJSON()).toEqual({ text: reply })
      sent = true
      await route.fulfill({ json: { id } })
    })
    await page.route('**' + path + '/cancel', async route => {
      cancelled = true
      await route.fulfill({ json: { id } })
    })
    await page.route('**' + path, route => {
      const answered = sent && ++afterReply > 1
      return route.fulfill({ json: {
        id, goal, state: cancelled ? 'cancelled' : sent ? 'running' : 'completed',
        chat: [{ role: 'assistant', text: 'Resultado inicial.' },
          ...(sent ? [{ role: 'user', text: reply }] : []),
          ...(answered ? [{ role: 'assistant', text: answer }] : [])],
        plan: [], steps: {}, decisions: [],
        events: [{ id: cancelled ? 4 : answered ? 3 : sent ? 2 : 1 }],
      } })
    })
    await page.goto(api.url + '/chat?m=' + id)
    const chat = page.getByRole('article', { name: goal })
    await expect(chat.getByText('Resultado inicial.')).toBeVisible()
    await page.getByRole('textbox', { name: 'Pide lo que quieras' }).fill(reply)
    await page.getByRole('button', { name: 'Pedir', exact: true }).click()
    await expect(chat.getByText(reply)).toBeVisible()
    await expect(chat.getByText(answer)).toBeVisible()
    await chat.getByRole('button', { name: 'Cancelar tarea', exact: true }).click()
    await expect(chat.getByText('Tarea cancelada.')).toBeVisible()
    expect(api.connections).toBe(1)
    expect(api.requests.filter(request => request.path.includes('/events'))).toEqual([])
  } finally { await api.close() }
})

test('el navegador recibe los eventos de la API F1 real en memoria', async ({ page, request }, info) => {
  const origin = process.env.NEXO_F1_API_ORIGIN
  test.skip(!origin, 'Requiere la API F1 con NEXO_ENGINE=runner, NEXO_STORE=memory y NEXO_MODEL=scripted')
  const titles = Array.from({ length: 3 }, (_, i) => `Integración ${info.project.name} ${i} · ${crypto.randomUUID()}`)
  const ids = await Promise.all(titles.map(async goal => {
    const response = await request.post(origin + '/v1/missions', { data: { goal }, headers: { 'Idempotency-Key': crypto.randomUUID() } })
    expect(response.status()).toBe(202)
    return (await response.json() as MissionSummary).id
  }))
  try {
    const observed: string[] = []
    page.on('request', req => {
      const url = new URL(req.url())
      if (url.pathname.startsWith('/v1/')) observed.push(req.method() + ' ' + url.pathname)
    })
    const stream = page.waitForResponse(res => res.url() === origin + '/v1/stream' && res.status() === 200)
    await page.goto(origin + '/chat')
    await stream
    for (const title of titles) await expect(page.getByRole('button', { name: new RegExp('^' + title) })).toContainText('Terminada')
    const missionPath = '/v1/missions/' + ids[0]
    const detail = page.waitForResponse(res => res.url() === origin + missionPath && res.ok())
    await page.getByRole('button', { name: new RegExp('^' + titles[0]) }).click()
    await detail
    const article = page.getByRole('article', { name: titles[0], exact: true })
    const baseline = observed.length
    await page.getByLabel('Pide lo que quieras', { exact: true }).fill(correction)
    const reply = page.waitForRequest(req => req.method() === 'POST' && req.url() === origin + missionPath + '/messages')
    await page.getByRole('button', { name: 'Pedir', exact: true }).click()
    const response = await (await reply).response()
    expect(response?.status()).toBe(202)
    await expect(article.getByText(correction, { exact: true })).toBeVisible()
    await article.getByText('Ver progreso').click()
    await expect(article.getByRole('list', { name: 'Pasos del encargo' }).getByText(correction, { exact: true })).toBeVisible()
    expect(observed.filter(path => path === 'GET /v1/stream')).toHaveLength(1)
    expect(observed.slice(baseline)).toEqual([`POST /v1/missions/${ids[0]}/messages`])
  } finally {
    await Promise.all(ids.map(id => request.post(origin + '/v1/missions/' + id + '/control', { data: { action: 'cancel' } })))
  }
})

test('Brisa muestra la acción y el coste exactos, permite editar y recordar, y aplica la calidad', async ({ page, baseURL }, info) => {
  const api = await fixture(baseURL!)
  const shots = process.env.NEXO_F1_SCREENSHOTS
  try {
    await page.goto(api.url + '/chat?m=' + item.missionId)
    await expect(page.getByRole('article', { name: missions[1].title })).toBeVisible()
    await expect.poll(() => api.connected).toBe(1)
    api.ask()
    const gate = page.getByRole('region', { name: 'Decisión pendiente' })
    await expect(gate.getByText(item.action!.summary, { exact: true })).toBeVisible()
    await expect(gate.getByText('Enviar correo · ana@example.com', { exact: true })).toBeVisible()
    await expect(page.getByText(/Coste estimado: 0,18\s*US\$/)).toBeVisible()
    const editor = gate.getByRole('textbox', { name: 'Contenido de la acción' })
    await expect(editor).toHaveValue('Hola Ana, ¿puedes el jueves a las 10?')
    const edit = 'Hola Ana, ¿puedes el jueves a las 12?'
    await editor.fill(edit)
    await gate.getByRole('checkbox', { name: /Recordar mi aprobación/ }).check()
    await accessible(page)
    if (shots) await page.screenshot({ path: join(shots, `f1-aprobacion__${info.project.name}__chat.png`), animations: 'disabled' })
    await gate.getByRole('button', { name: 'Enviar', exact: true }).click()
    await expect(gate).not.toBeVisible()
    await expect(page.getByText('Texto enviado: ' + edit)).toBeVisible()
    expect(api.requests).toContainEqual({ method: 'POST', path: '/v1/attention/approve-mail/resolve', body: { choice: 'approve', edit, remember: true } })
    expect(api.events).toContainEqual(expect.objectContaining({ type: 'tool.completed', summary: edit }))
    await page.getByRole('button', { name: /^Nexo .* Inicio$/ }).click()
    await page.getByRole('button', { name: 'Ajustes', exact: true }).click()
    await expandSettings(page)
    const quality = page.getByRole('group', { name: 'Calidad' })
    await expect(quality.getByRole('button')).toHaveText(['Rápida', 'Equilibrada', 'Máxima'])
    const maximum = quality.getByRole('button', { name: 'Máxima' })
    await maximum.click()
    await expect(maximum).toHaveAttribute('aria-pressed', 'true')
    if (shots) await page.screenshot({ path: join(shots, `f1-calidad__${info.project.name}__ajustes.png`), animations: 'disabled' })
    await page.getByRole('button', { name: 'Volver a Inicio', exact: true }).click()
    await expect(quality).not.toBeVisible()
    const composer = page.getByRole('form', { name: 'Nuevo encargo' })
    await composer.getByLabel('Pide lo que quieras', { exact: true }).fill('Un encargo nuevo')
    await composer.getByRole('button', { name: 'Pedir', exact: true }).click()
    await expect(page.getByRole('article', { name: 'Un encargo nuevo' })).toBeVisible()
    expect(api.requests).toContainEqual({ method: 'POST', path: '/v1/missions', body: { goal: 'Un encargo nuevo', quality: 'maxima' }, idempotency: expect.any(String) })
    expect(api.requests.filter(request => request.path === '/v1/models')).toHaveLength(1)
    expect(api.connections).toBe(1)
  } finally { await api.close() }
})
