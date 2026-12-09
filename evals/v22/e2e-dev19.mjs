#!/usr/bin/env node
// Pruebas de extremo a extremo contra dev19 (nexo-v22-api), por la misma API que usa la web, como un usuario aparte.
// Nacen de la prueba de Denis del 9-dic-2026: canal en tiempo real cortado, agenda en 500, 12 s para crear la misión,
// 2 min hasta la ficha, búsquedas de 60 s y una misión que fallaba al tercer rechazo de la revisión.
//
// Uso (con acceso IAP de la cuenta que firma el token):
//   E2E_TOKEN=$(gcloud auth print-identity-token --audiences=<cliente programático de IAP>) \
//   node evals/v22/e2e-dev19.mjs [--url https://…] [--cap-cents 400] [--only basico,canal,rapida,hotel,app]
//
// Gasta en modelos: «rapida» céntimos, «hotel» 0,30–1 $, «app» 0 $ (se cancela antes de empezar). Se para al pasar
// el tope (`--cap-cents`). Devuelve código 1 si falla algún criterio; imprime un informe en Markdown.

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) =>
  value.startsWith('--') ? [...pairs, [value.slice(2), all[index + 1]?.startsWith('--') ? 'true' : all[index + 1] ?? 'true']] : pairs, []))
const base = (args.url ?? process.env.E2E_URL ?? 'https://nexo-v22-api-jq5zm7qymq-ew.a.run.app').replace(/\/$/, '')
const token = process.env.E2E_TOKEN
const capCents = Number(args['cap-cents'] ?? 400)
const only = args.only ? new Set(String(args.only).split(',')) : undefined
if (!token) { console.error('Falta E2E_TOKEN.'); process.exit(2) }

const results = []
let spentCents = 0
const record = (scenario, check, ok, detail = '') => { results.push({ scenario, check, ok, detail }); console.log((ok ? '✓' : '✗') + ' ' + scenario + ' · ' + check + (detail ? ' · ' + detail : '')) }
const headers = extra => ({ Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...extra })
async function call(method, path, body, extra) {
  const started = Date.now()
  const response = await fetch(base + path, { method, headers: headers(extra), ...(body ? { body: JSON.stringify(body) } : {}) })
  const text = await response.text()
  let json; try { json = JSON.parse(text) } catch { json = undefined }
  return { status: response.status, ms: Date.now() - started, json, text }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const key = name => 'e2e-' + name + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10)

async function create(goal) {
  const r = await call('POST', '/v1/missions', { goal }, { 'Idempotency-Key': key('mision') })
  return { ...r, id: r.json?.id }
}
async function read(id) { return (await call('GET', '/v1/missions/' + encodeURIComponent(id))).json }
const toolTimes = events => {
  const open = new Map(), done = []
  for (const e of events ?? []) {
    if (e.type === 'tool.started') open.set(e.toolUseId, e)
    if (e.type === 'tool.completed' && open.has(e.toolUseId)) { const s = open.get(e.toolUseId); done.push({ tool: e.tool, ok: e.ok, ms: e.at - s.at, summary: e.summary }) }
  }
  return done
}
/** Sigue la misión hasta un estado final o de espera; `onAttention` responde a lo que se pida. */
async function follow(id, { timeoutMs, onAttention }) {
  const until = Date.now() + timeoutMs
  const answered = new Set()
  let doc
  while (Date.now() < until) {
    doc = await read(id)
    const open = (await call('GET', '/v1/attention?state=open')).json
    const items = (Array.isArray(open) ? open : open?.items ?? []).filter(item => item.missionId === id && !answered.has(item.id))
    for (const item of items) {
      const choice = onAttention?.(item)
      if (choice === undefined) return { doc, waitingOn: item }
      answered.add(item.id)
      const r = await call('POST', '/v1/attention/' + encodeURIComponent(item.id) + '/resolve', { choice })
      record('seguimiento', 'responder «' + item.title.slice(0, 50) + '»', r.status < 300, 'HTTP ' + r.status)
    }
    if (['completed', 'failed', 'cancelled'].includes(doc?.state)) return { doc }
    await sleep(2000)
  }
  return { doc, timedOut: true }
}
const cost = doc => (doc?.usage?.costCents ?? 0)
const firstAt = (doc, type) => doc?.events?.find(e => e.type === type)?.at

async function basico() {
  for (const path of ['/v1/health', '/v1/me/flags', '/v1/attention?state=open', '/v1/missions', '/v1/agenda', '/v1/automations', '/v1/me/settings']) {
    const r = await call('GET', path)
    record('básico', 'GET ' + path, r.status === 200 && r.ms < 2000, 'HTTP ' + r.status + ' en ' + r.ms + ' ms')
  }
}

async function canal() {
  const controller = new AbortController()
  const started = Date.now()
  let counters = 0, ended = false
  try {
    const response = await fetch(base + '/v1/stream', { headers: headers({ Accept: 'text/event-stream' }), signal: controller.signal })
    const reader = response.body.getReader()
    const stop = setTimeout(() => controller.abort(), 20_000)
    for (;;) {
      const { done, value } = await reader.read()
      if (done) { ended = true; break }
      counters += (new TextDecoder().decode(value).match(/event: counters/g) ?? []).length
    }
    clearTimeout(stop)
  } catch { /* cortado por nosotros a los 20 s */ }
  const open = Date.now() - started
  record('canal', 'sigue abierto 20 s', !ended && open >= 19_000, 'abierto ' + open + ' ms' + (ended ? ' (lo cerró el servidor)' : ''))
  record('canal', 'envía contadores', counters > 0, counters + ' eventos')
}

async function rapida() {
  const c = await create('¿Qué hora es ahora en Tokio?')
  record('rápida', 'crear en < 3 s', c.status === 202 && c.ms < 3000, 'HTTP ' + c.status + ' en ' + c.ms + ' ms')
  if (!c.id) return
  const { doc, timedOut } = await follow(c.id, { timeoutMs: 240_000, onAttention: item => item.id.startsWith('budget-start-') || item.id.startsWith('ficha-start-') ? 'start' : undefined })
  spentCents += cost(doc)
  const start = firstAt(doc, 'mission.started') ?? firstAt(doc, 'mission.resumed')
  record('rápida', 'arranca en < 20 s', !!start && start - doc.createdAt < 20_000, start ? (start - doc.createdAt) + ' ms' : 'no arrancó')
  record('rápida', 'termina', doc?.state === 'completed' && !timedOut, 'estado ' + doc?.state + ' en ' + ((doc?.updatedAt ?? 0) - (doc?.createdAt ?? 0)) + ' ms')
  const text = (doc?.events ?? []).filter(e => e.type === 'message.completed').map(e => e.text).join('\n')
  record('rápida', 'responde con una hora', /\b\d{1,2}[:.]\d{2}\b/.test(text), text.slice(0, 80).replace(/\s+/g, ' '))
  const team = await call('GET', '/v1/missions/' + c.id + '/team')
  record('rápida', 'Equipo con una fila', team.status === 404 || team.json?.rows?.length === 1, 'HTTP ' + team.status + ' · filas ' + (team.json?.rows?.length ?? '-'))
  record('rápida', 'coste', true, (cost(doc) / 100).toFixed(2) + ' $')
}

async function hotel() {
  const c = await create('búscame un hotel por menos de 100€ para 3 personas del 11 al 14 de diciembre en el centro de oviedo')
  record('hotel', 'crear en < 3 s', c.status === 202 && c.ms < 3000, 'HTTP ' + c.status + ' en ' + c.ms + ' ms')
  if (!c.id) return
  let fichaAt
  const { doc, waitingOn, timedOut } = await follow(c.id, { timeoutMs: 600_000, onAttention: item => {
    if (item.id.startsWith('ficha-start-') || item.id.startsWith('budget-start-') || item.id.startsWith('plan-start-')) { fichaAt ??= Date.now(); return 'start' }
    return undefined
  } })
  spentCents += cost(doc)
  const start = firstAt(doc, 'mission.started') ?? firstAt(doc, 'mission.resumed')
  record('hotel', 'arranca en < 20 s', !!start && start - doc.createdAt < 20_000, start ? (start - doc.createdAt) + ' ms' : 'no arrancó')
  const proposed = doc?.events?.find(e => e.type === 'ficha.proposed')
  if (proposed) {
    record('hotel', 'ficha propuesta en < 45 s', proposed.at - doc.createdAt < 45_000, (proposed.at - doc.createdAt) + ' ms')
    const parts = proposed.proposal?.parts
    record('hotel', 'ficha solo con hotel', Array.isArray(parts) && parts.length === 1 && parts[0] === 'hotel', JSON.stringify(parts ?? 'todas'))
  }
  const tools = toolTimes(doc?.events)
  const searches = tools.filter(t => t.tool === 'web_search')
  record('hotel', 'búsquedas en < 25 s', searches.length > 0 && searches.every(t => t.ms < 25_000), searches.map(t => (t.ok ? '' : '✗') + Math.round(t.ms / 1000) + ' s').join(', ') || 'ninguna')
  record('hotel', 'búsquedas sin fallo', searches.every(t => t.ok), searches.filter(t => !t.ok).length + ' fallidas de ' + searches.length)
  const sections = tools.filter(t => t.tool === 'section_update')
  record('hotel', 'rellena la ficha', !proposed || sections.some(t => t.ok), sections.map(t => t.ok ? 'ok' : '✗').join(', ') || 'sin section_update')
  const blocker = waitingOn?.id.startsWith('verify-')
  record('hotel', 'termina o pide ayuda (nunca falla)', !timedOut && (doc?.state === 'completed' || blocker), 'estado ' + doc?.state + (waitingOn ? ' · espera «' + waitingOn.title + '»' : ''))
  record('hotel', 'duración total < 5 min', ((doc?.updatedAt ?? 0) - (doc?.createdAt ?? 0)) < 300_000, ((doc?.updatedAt ?? 0) - (doc?.createdAt ?? 0)) + ' ms')
  record('hotel', 'coste < 1,50 $', cost(doc) < 150, (cost(doc) / 100).toFixed(2) + ' $')
  if (waitingOn) await call('POST', '/v1/missions/' + c.id + '/control', { action: 'cancel' }, { 'Idempotency-Key': key('cancel') })
}

async function app() {
  const c = await create('Desarrolla una webapp que permita almacenar gastos personales, clasificarlos y enviar alertas por email')
  record('app', 'crear en < 3 s', c.status === 202 && c.ms < 3000, 'HTTP ' + c.status + ' en ' + c.ms + ' ms')
  if (!c.id) return
  let asked
  const { doc } = await follow(c.id, { timeoutMs: 60_000, onAttention: item => { if (item.id.startsWith('budget-start-')) { asked = item; return 'cancel' } return undefined } })
  spentCents += cost(doc)
  record('app', 'pregunta el coste antes de empezar', !!asked && /costará/.test(asked.title), asked?.title ?? 'no preguntó')
  record('app', '«No, déjalo» cancela sin gastar', doc?.state === 'cancelled' && cost(doc) === 0, 'estado ' + doc?.state + ' · ' + (cost(doc) / 100).toFixed(2) + ' $')
}

const scenarios = { basico, canal, rapida, hotel, app }
for (const [name, run] of Object.entries(scenarios)) {
  if (only && !only.has(name)) continue
  if (spentCents >= capCents) { record(name, 'tope de gasto', false, 'no se ejecuta: ' + (spentCents / 100).toFixed(2) + ' $ gastados'); continue }
  try { await run() } catch (error) { record(name, 'sin excepción', false, String(error).slice(0, 200)) }
}
const failed = results.filter(r => !r.ok)
console.log('\n## Resultado e2e dev19 · ' + new Date().toISOString() + '\n\n| Escenario | Criterio | | Detalle |\n|---|---|---|---|\n' +
  results.map(r => `| ${r.scenario} | ${r.check} | ${r.ok ? '✓' : '✗'} | ${r.detail.replace(/\|/g, '/')} |`).join('\n') +
  `\n\n${results.length - failed.length}/${results.length} criterios · gasto ${(spentCents / 100).toFixed(2)} $`)
process.exit(failed.length ? 1 : 0)
