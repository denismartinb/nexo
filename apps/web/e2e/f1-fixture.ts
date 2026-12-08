import { createServer, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { createHash, randomUUID } from 'node:crypto'
import { test as base, expect } from '@playwright/test'
import type { AttentionItem, MissionEvent, MissionSummary, PlanStep, UserStreamEvent } from '@nexo/contracts'
import type { MissionDocument } from '../src/brisa/f1-mission'

type Payload = MissionEvent extends infer Event ? Event extends MissionEvent ? Omit<Event, 'at' | 'seq' | 'missionId'> : never : never
type Scenario = NonNullable<MissionDocument['events']>
type Document = MissionSummary & { goal: string; events: Scenario; needsDocument?: true }
type Event = MissionEvent | UserStreamEvent
type Resolve = NonNullable<AttentionItem['resolution']>['choice']

const result = 'Respuesta del proveedor de pruebas: aquí tienes el informe de lectura.'
const steps = (state: PlanStep['state']): PlanStep[] => [
  { id: 'prepare', title: 'Consultar el contexto', state: 'done' },
  { id: 'deliver', title: 'Preparar la entrega', state },
]

async function scriptedApi(origin: string) {
  const missions = new Map<string, Document>()
  const items = new Map<string, AttentionItem>()
  const streams = new Set<ServerResponse>()
  const log: { id: number; event: Event }[] = []
  const requests: { method: string; path: string; body?: unknown }[] = []
  const wire = ({ id, event }: (typeof log)[number]) => `id: ${id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
  function publish(event: Event) {
    const entry = { id: log.length + 1, event }
    log.push(entry)
    for (const stream of streams) stream.write(wire(entry))
  }
  function emit(mission: Document, payload: Payload) {
    const event = { ...payload, missionId: mission.id, seq: mission.events.length + 1, at: Math.max(Date.now(), mission.updatedAt + 1) } as MissionEvent
    mission.events.push(event)
    mission.updatedAt = event.at
    publish(event)
  }
  function summary({ events: _, goal: __, ...mission }: Document) {
    return mission
  }
  function change(mission: Document, state: Document['state']) {
    mission.state = state
    publish({ type: 'mission.summary', mission: summary(mission) })
  }
  function message(mission: Document, role: 'user' | 'assistant', text: string) {
    const messageId = randomUUID()
    emit(mission, { type: 'message.completed', messageId, role, text })
    return messageId
  }
  function complete(mission: Document, text = result) {
    emit(mission, { type: 'plan.updated', steps: steps('done') })
    message(mission, 'assistant', text)
    emit(mission, { type: 'mission.completed', summary: text, artifactIds: [] })
    change(mission, 'completed')
  }
  function ask(mission: Document, details?: Partial<AttentionItem>) {
    const item: AttentionItem = {
      id: randomUUID(), missionId: mission.id, kind: 'approval', state: 'open', createdAt: Date.now(),
      title: 'Preparar la entrega',
      action: { verb: 'Preparar', target: mission.goal, summary: 'Redactar un resultado útil para el objetivo.', risks: [] },
      preview: { type: 'text', content: 'No envía ni publica nada.', editable: false },
      options: [{ id: 'approve', label: 'Aprobar', style: 'primary' }, { id: 'reject', label: 'Todavía no', style: 'secondary' }],
      ...details,
    }
    items.set(item.id, item)
    mission.attentionCount = 1
    emit(mission, { type: 'plan.updated', steps: steps('active') })
    emit(mission, { type: 'attention.requested', item })
    change(mission, 'waiting_user')
    return item
  }
  function seed(goal: string, state: 'running' | 'completed' | 'waiting_user' = 'completed', key = randomUUID()) {
    const id = createHash('sha256').update(key).digest('hex')
    if (missions.has(id)) return missions.get(id)!
    const mission: Document = { id, goal, title: goal, state: 'running', origin: 'user', attentionCount: 0, createdAt: Date.now(), updatedAt: Date.now(), events: [] }
    missions.set(id, mission)
    emit(mission, { type: 'mission.started' })
    if (state === 'waiting_user') ask(mission)
    if (state === 'completed') complete(mission)
    return mission
  }
  function resolve(item: AttentionItem, choice: Resolve) {
    const mission = missions.get(item.missionId)!
    const resolution = { choice, by: 'user' as const }
    items.set(item.id, { ...item, state: 'resolved', resolution })
    mission.attentionCount = 0
    emit(mission, { type: 'attention.resolved', itemId: item.id, resolution })
    mission.attentionCount = [...items.values()].filter(row => row.missionId === mission.id && row.state === 'open').length
    if (mission.attentionCount) { change(mission, 'waiting_user'); return }
    if (item.kind === 'decision') { change(mission, 'running'); return }
    if (choice === 'approve') complete(mission)
    else {
      emit(mission, { type: 'plan.updated', steps: steps('skipped') })
      emit(mission, { type: 'mission.failed', message: 'Ese paso no se hará.', retryable: false })
      change(mission, 'failed')
    }
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, origin)
    const path = url.pathname
    const method = req.method!
    const json = (data: unknown, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
    const entry: (typeof requests)[number] = { method, path }
    requests.push(entry)
    try {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk)
      const raw = Buffer.concat(chunks)
      if (path === '/v1/stream') {
        const last = Number(req.headers['last-event-id'] ?? log.length)
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
        res.write(': conectado\n\n')
        for (const event of log.slice(last)) res.write(wire(event))
        streams.add(res)
        res.on('close', () => streams.delete(res))
      } else if (path === '/v1/missions' && method === 'POST') {
        const body = entry.body = JSON.parse(raw.toString())
        const mission = seed(body.goal, 'completed', String(req.headers['idempotency-key']))
        json(summary(mission), 202)
      } else if (path === '/v1/missions' && method === 'GET') json({ missions: [...missions.values()].map(summary), nextCursor: null })
      else if (path === '/v1/attention' && method === 'GET') json([...items.values()].filter(item => item.state === 'open'))
      else if (/^\/v1\/missions\/[^/]+\/messages\/[^/]+\/elsewhere$/.test(path) && method === 'POST') {
        // P15 · «Es otra cosa»: la original pierde el turno y el texto abre una misión nueva.
        const [, id, messageId] = path.match(/^\/v1\/missions\/([^/]+)\/messages\/([^/]+)\/elsewhere$/)!
        const original = missions.get(id)
        const text = original?.events.find(event => event.type === 'message.completed' && event.messageId === messageId)
        if (!original || !text || text.type !== 'message.completed') return json({ message: 'Mensaje inexistente.' }, 404)
        emit(original, { type: 'message.moved', messageId, to: 'pendiente' })
        const next = seed(text.text, 'completed', String(req.headers['idempotency-key']))
        json({ retracted: true, mission: summary(next) }, 201)
      } else {
        const [, id, action] = path.match(/^\/v1\/(?:missions|attention)\/([^/]+)(?:\/([^/]+))?$/) ?? []
        const mission = missions.get(id), item = items.get(id)
        if (mission && !action && method === 'GET') json(mission)
        else if (mission && action === 'messages' && method === 'POST') {
          const body = entry.body = JSON.parse(raw.toString())
          const messageId = message(mission, 'user', body.text)
          message(mission, 'assistant', 'He incorporado la corrección.')
          json({ id: messageId, role: 'user', text: body.text }, 202)
        } else if (item && action === 'resolve' && method === 'POST') {
          const body = entry.body = JSON.parse(raw.toString())
          if (!item.options.some(option => option.id === body.choice)) return json({ message: 'Opción desconocida' }, 400)
          resolve(item, body.choice)
          json(items.get(id))
        } else if (id) json({ message: 'Ruta de misión no implementada' }, 404)
        else {
          const response = await fetch(url, {
            method, headers: req.headers['content-type'] ? { 'content-type': req.headers['content-type'] } : undefined,
            ...(raw.length ? { body: raw } : {}),
          })
          const headers = Object.fromEntries(response.headers)
          delete headers['content-length']
          delete headers['content-encoding']
          res.writeHead(response.status, headers).end(Buffer.from(await response.arrayBuffer()))
        }
      }
    } catch (error) {
      json({ message: String(error) }, 500)
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Falta la dirección de la API de prueba')
  return {
    origin: 'http://127.0.0.1:' + address.port, seed, ask, message, emit, publish, items, requests,
    get connected() { return streams.size },
    async close() {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    },
  }
}

export const test = base.extend<{ api: Awaited<ReturnType<typeof scriptedApi>>; backendURL: string }>({
  backendURL: 'http://127.0.0.1:8080',
  api: async ({ backendURL }, use) => {
    const api = await scriptedApi(process.env.NEXO_F1_API_ORIGIN ?? backendURL)
    try { await use(api) }
    finally { await api.close() }
  },
  baseURL: async ({ api }, use) => { await use(api.origin) },
})

export { base, expect }
