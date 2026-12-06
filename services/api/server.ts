import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import express from 'express'
import type { ErrorRequestHandler, Response } from 'express'
import { z } from 'zod'
import { Engine } from './engine.ts'
import { eachConcurrent } from './concurrency.ts'
import { GcsOutputStore, MemoryOutputStore } from './outputs.ts'
import { event, Problem, stepIdPattern, summary, terminal, type Mission } from './mission.ts'
import { MissionTasks } from './mission-tasks.ts'
import { conversationInstruction, conversationOutput, Threads } from './conversation.ts'
import { browserAction, browserUrl, BrowserWorker, operate } from './browser.ts'
import { Canvases, generateCanvas, htmlDigest, previewHeaders, previewHtml } from './canvas.ts'
import { prototypeHtml } from './prototype-artifact.ts'
import { Workspace } from './workspace.ts'
import { ProjectWorkspace } from './project.ts'
import { ProjectDelivery } from './project-delivery.ts'
import { GcsSiteObjects } from './site-release.ts'
import { AnthropicVertex, OpenAIOnVertex, Vertex, type Model } from './model.ts'
import { allowedOrigin } from './origin.ts'
import { FirestoreStore, MemoryStore } from './store.ts'
import { Automations, FirestoreAutomations, GoogleTriggers, MemoryAutomations, type TriggerJob } from './automations.ts'
import { eventId, eventKey, exposedRule, ruleId, ruleInput } from './automation-types.ts'
import { ProjectEmail } from './email.ts'
import { ClaudeWorker, CodeSubscriptionModel, execution, FallbackBudget, SubscriptionModel } from './claude.ts'
import { authConfiguration, ownerMiddleware, Owner } from './owner.ts'
import { allowedEntrypoint, requiresWebOwner } from './entrypoint.ts'
import { ModelCatalog, vertexModels } from './model-catalog.ts'
import { modelCatalogRoute } from './models-route.ts'
import { ScriptedModel } from './scripted-model.ts'
import { startInProcessMissionTick } from './local-scheduler.ts'
import { Firestore } from '@google-cloud/firestore'
import { firestoreDatabaseId } from './firestore-database.ts'
import { legacyOwnerMigration } from './user-backfill.ts'

const project = process.env.GOOGLE_CLOUD_PROJECT ?? 'mov-dev19'
const storeMode = process.env.NEXO_STORE ?? 'firestore'
const modelMode = process.env.NEXO_MODEL
if (!['firestore', 'memory'].includes(storeMode)) throw new Error('NEXO_STORE debe ser firestore o memory.')
if (modelMode && modelMode !== 'scripted') throw new Error('NEXO_MODEL solo admite scripted como proveedor local.')
const authConfig = authConfiguration()
if (process.env.NODE_ENV === 'production' && storeMode === 'memory') throw new Error('NEXO_STORE=memory no está permitido en producción.')
if (process.env.NODE_ENV === 'production' && modelMode === 'scripted') throw new Error('NEXO_MODEL=scripted no está permitido en producción.')
const memoryMode = storeMode === 'memory'
const scriptedMode = modelMode === 'scripted'
if (scriptedMode && !memoryMode) throw new Error('NEXO_MODEL=scripted requiere NEXO_STORE=memory.')
const localMode = memoryMode && scriptedMode
const localAccess = authConfig.local
const store = memoryMode ? new MemoryStore() : new FirestoreStore(project)
const threads = new Threads(project, memoryMode)
const gemini = new Vertex(project, 'gemini-2.5-flash', 'europe-west1')
const geminiCode = new Vertex(project, 'gemini-2.5-pro', 'europe-west1')
const owner = new Owner(process.env.NEXO_OWNER_IAP_AUDIENCE, undefined, authConfig.allowedEmails)
const claude = new ClaudeWorker(process.env.NEXO_CLAUDE_URL, process.env.NEXO_CLAUDE_AUDIENCE,
  process.env.NEXO_ENABLE_CLAUDE_CODES === 'true' && !!process.env.NEXO_OWNER_IAP_AUDIENCE, process.env.NEXO_CLAUDE_CA_PEM)
const fallbackBudget = new FallbackBudget(project, Number(process.env.NEXO_CLAUDE_MONTHLY_FALLBACK_CENTS ?? 0))
const browser = new BrowserWorker(process.env.NEXO_BROWSER_URL, process.env.NEXO_BROWSER_CA_PEM)
const vertexConfigs = vertexModels.map(config => config.publisher === 'anthropic' && /^(claude-opus|claude-haiku)-5-5$/.test(config.model)
  ? { ...config, location: process.env.NEXO_ANTHROPIC_VERTEX_LOCATION ?? 'global' }
  : config)
const modelCatalog = new ModelCatalog({ project, claudeStatus: () => claude.status(), scripted: scriptedMode, candidates: vertexConfigs })
const scripted = scriptedMode ? new ScriptedModel() : undefined
const modelInstances = new Map<string, Model>([['gemini-2.5-flash', gemini]])
function selectModel(mission: Mission): Model {
  const id = mission.model ?? (mission.execution?.provider === 'claude' ? 'claude' : scriptedMode ? 'scripted' : 'gemini-2.5-flash')
  if (id === 'claude') return new SubscriptionModel(claude, gemini, fallbackBudget, mission)
  if (id === 'scripted' && scripted) return scripted
  const config = vertexConfigs.find(candidate => candidate.id === id)
  if (!config) throw new Problem(400, 'El modelo de la misión no está configurado.')
  let model = modelInstances.get(id)
  if (!model) {
    model = config.publisher === 'google' ? new Vertex(project, config.model, config.location)
      : config.publisher === 'anthropic' ? new AnthropicVertex({ project, model: config.model, location: config.location })
        : new OpenAIOnVertex({ project, model: config.model, location: config.location })
    modelInstances.set(id, model)
  }
  return model
}
const canvases = new Canvases(store)
const workspaceBucket = process.env.NEXO_WORKSPACE_BUCKET
const projectObjects = workspaceBucket ? new GcsSiteObjects(workspaceBucket) : undefined
const projectWorkspace = new ProjectWorkspace(new Workspace(process.env.NEXO_WORKSPACE_ENDPOINT, process.env.NEXO_WORKSPACE_IMAGE),
  projectObjects)
const projectDelivery = workspaceBucket && projectObjects && browser.available && process.env.NEXO_PROJECT_DELIVERY === 'true'
  ? new ProjectDelivery(projectWorkspace, browser, projectObjects, workspaceBucket) : undefined
const engine = new Engine(store, selectModel,
  Date.now, (mission, signal) => {
    if (Date.now() - mission.createdAt >= 600_000) throw new Problem(410, 'La sesión del navegador ha caducado.')
    return operate(browser, selectModel(mission), mission.id, mission.browserUrl!, mission.goal, signal)
  }, projectWorkspace, projectDelivery, mission => ({ model: new CodeSubscriptionModel(claude, geminiCode, mission), provider: 'claude' }),
  memoryMode ? new MemoryOutputStore() : new GcsOutputStore(process.env.NEXO_OUTPUT_BUCKET ?? 'nexo-agente-artifacts-' + project))
const missionTasks = new MissionTasks()
const localRuns = new Set<string>()
async function schedule(m: Mission) {
  if (memoryMode) {
    if (m.nextRunAt === null || terminal(m) || localRuns.has(m.id)) return
    localRuns.add(m.id)
    void (async () => {
      try {
        for (let attempt = 0; attempt < 24; attempt++) {
          const current = await store.read(m.id)
          if (!current || current.nextRunAt === null || terminal(current)) break
          await delay(Math.min(Math.max(0, current.nextRunAt - Date.now()), 400))
          await engine.work(m.id)
        }
      } catch {
        console.warn(JSON.stringify({ event: 'mission.local_worker_failed' }))
      } finally { localRuns.delete(m.id) }
    })()
    return
  }
  try { await missionTasks.enqueue(m) }
  catch (error) {
    const status = error instanceof Error && 'status' in error ? error.status : undefined
    console.warn(JSON.stringify({ event: 'mission.enqueue_failed', status: typeof status === 'number' ? status : null }))
  }
}
let localAutomationProcess: ((job: TriggerJob) => Promise<void>) | undefined
const localTriggers = {
  async enqueue(job: TriggerJob) { await localAutomationProcess?.(job) },
  async publish(job: TriggerJob) { await localAutomationProcess?.(job) },
}
const automations = new Automations(memoryMode ? new MemoryAutomations(scriptedMode) : new FirestoreAutomations(project), { async create(key, input) {
  const model = input.execution?.provider === 'claude' ? 'claude' : (await modelCatalog.list()).default
  const mission = await engine.create(key, { ...input, model })
  await schedule(mission)
  return mission
} }, memoryMode ? localTriggers : new GoogleTriggers(), new ProjectEmail(process.env.NEXO_EMAIL_SECRET))
if (memoryMode) {
  localAutomationProcess = job => automations.process(job)
  startInProcessMissionTick(() => engine.tick())
  const scheduler = setInterval(() => {
    void automations.sweep().catch(() => console.warn(JSON.stringify({ event: 'automation.local_scheduler_failed' })))
  }, 1000)
  scheduler.unref()
}
const app = express()
app.disable('x-powered-by')
const entrypoint = process.env.NEXO_ENTRYPOINT
app.use(ownerMiddleware(owner, { local: localAccess, protectAll: requiresWebOwner(entrypoint),
  ...(!memoryMode && process.env.NEXO_LEGACY_OWNER_EMAIL ? { prepare: legacyOwnerMigration(
    new Firestore({ projectId: project, databaseId: firestoreDatabaseId() }), process.env.NEXO_LEGACY_OWNER_EMAIL) } : {}),
}))
app.use(async (req, res, next) => {
  if (!allowedEntrypoint(entrypoint, req.path)) { res.sendStatus(404); return }
  next()
})
const requireOwner = async (req: express.Request, res: express.Response) => {
  if (!res.locals.ownerVerified) await owner.require(req.get('X-Goog-IAP-JWT-Assertion'))
}
const id = z.string().regex(/^[a-f0-9]{64}$/)
const decisionId = z.string().regex(new RegExp('^[a-f0-9]{64}\\.' + stepIdPattern + '$'))
const input = z.object({
  goal: z.string().trim().min(1).max(900),
  recipe: z.literal('review-brief').optional(),
  params: z.record(z.string(), z.string().trim().min(1).max(200)).optional(),
  model: z.string().trim().min(1).max(100).optional(),
  execution: execution.optional(),
  browserUrl: browserUrl.optional(),
  project: z.enum(['web']).optional(),
}).strict().refine(value => (value.recipe || !value.params) && (!value.browserUrl || (!value.recipe && value.execution?.provider !== 'claude')))

app.use('/v1', (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (req.method === 'POST' && !req.is('application/json')) return next(new Problem(415, 'Se requiere application/json.'))
  const origin = req.get('Origin')
  if (req.method === 'POST' && origin && !allowedOrigin(origin, req.get('Host'), req.get('Sec-Fetch-Site'))) return next(new Problem(403, 'Origen no autorizado.'))
  next()
}, express.json({ limit: '16kb' }))

app.get('/v1/health', async (req, res) => {
  const assertion = req.get('X-Goog-IAP-JWT-Assertion')
  let ownerAccess = res.locals.ownerVerified === true
  if (!ownerAccess && assertion) {
    try { await requireOwner(req, res); ownerAccess = true } catch (error) { if (!(error instanceof Problem) || error.status !== 403) throw error }
  }
  res.json({ service: 'nexo', version: 1, ownerAccess: ownerAccess || localAccess, user: res.locals.user })
})
app.get('/v1/models', modelCatalogRoute(modelCatalog, requireOwner))
app.use('/v1/canvas', async (req, res, next) => {
  await requireOwner(req, res)
  next()
})
app.get('/v1/canvas', (_req, res) => { res.json({ available: true }) })
app.get('/v1/canvas/:id', async (req, res) => {
  res.json(await canvases.read(id.parse(req.params.id)))
})
app.get('/v1/projects/:id/build', async (req, res) => {
  await requireOwner(req, res)
  const mission = await store.read(id.parse(req.params.id))
  if (!mission?.projectBuild) throw new Problem(404, 'No hay una compilación del proyecto.')
  const { files, logs, html } = await projectWorkspace.read(mission)
  res.json({ ...mission.projectBuild, files, logs, previewHtml: html, preview: mission.projectPreview, release: mission.projectRelease })
})
app.get('/v1/projects/:id/screenshot', async (req, res) => {
  await requireOwner(req, res)
  const mission = await store.read(id.parse(req.params.id))
  if (!mission || !projectDelivery) throw new Problem(404, 'No hay captura verificada.')
  res.set('X-Content-Type-Options', 'nosniff').type('jpeg').send(await projectDelivery.screenshot(mission))
})
app.get('/v1/projects/:id/release', async (req, res) => {
  await requireOwner(req, res)
  const mission = await store.read(id.parse(req.params.id))
  if (!mission || !projectDelivery) throw new Problem(404, 'No hay una versión privada activa.')
  res.set(previewHeaders).attachment('nexo-proyecto-v' + mission.projectRelease?.active + '.html')
    .send(await projectDelivery.releasedHtml(mission))
})
app.post('/v1/projects/:id/rollback', async (req, res) => {
  await requireOwner(req, res)
  const target = id.parse(req.params.id)
  const { version, generation } = z.object({ version: z.number().int().positive(),
    generation: z.string().regex(/^[1-9][0-9]{0,3}$/) }).strict().parse(req.body)
  const mission = await store.read(target)
  if (!mission || !projectDelivery || !terminal(mission)) throw new Problem(409, 'El proyecto no admite cambiar de versión ahora.')
  if (mission.projectRelease?.generation !== generation) throw new Problem(409, 'La versión activa ha cambiado.')
  await projectDelivery.release(mission, version)
  const release = await store.change(target, current => {
    if (!current || !terminal(current) || current.projectRelease?.generation !== generation) {
      throw new Problem(409, 'La versión activa ha cambiado.')
    }
    current.projectRelease = mission.projectRelease
    event(current, 'project.rollback', String(version))
    return { value: current.projectRelease, mission: current }
  })
  res.json(release)
})
app.post('/v1/canvas/:id/generate', async (req, res) => {
  const key = id.parse(req.params.id)
  const mission = await store.read(key)
  if (!mission || mission.state !== 'completed') throw new Problem(409, 'Completa la misión para preparar un entregable.')
  const model = selectModel(mission)
  if (!model.prompt) throw new Problem(503, 'El modelo seleccionado no admite entregables web.')
  const content = await generateCanvas(mission, model.prompt.bind(model), browser.inspect.bind(browser))
  res.status(201).json(await canvases.save(key, content, mission.model ?? 'Gemini', Date.now()))
})
app.post('/v1/canvas/:id/request', async (req, res) => {
  const { version } = z.object({ version: z.number().int().positive() }).strict().parse(req.body)
  res.json(await canvases.request(id.parse(req.params.id), version))
})
app.post('/v1/canvas/:id/resolve', async (req, res) => {
  const { approval, choice } = z.object({ approval: z.uuid(), choice: z.enum(['approve', 'reject']) }).strict().parse(req.body)
  res.json(await canvases.resolve(id.parse(req.params.id), approval, choice))
})
app.get('/v1/canvas/:id/:operation/:version', async (req, res, next) => {
  const operation = req.params.operation
  if (operation !== 'preview' && operation !== 'download') return next()
  const canvas = await canvases.read(id.parse(req.params.id))
  const version = req.params.version === 'active' ? canvas.active : z.coerce.number().int().positive().parse(req.params.version)
  const revision = canvas.revisions.find(item => item.version === version)
  if (!revision) throw new Problem(404, 'Vista privada inexistente.')
  const html = previewHtml(revision)
  if (revision.htmlDigest && revision.htmlDigest !== htmlDigest(html)) throw new Problem(409, 'La página ya no coincide con el HTML verificado.')
  if (operation === 'download') res.attachment('nexo-v' + revision.version + '.html')
  res.set(previewHeaders).type('html').send(html)
})
app.get('/v1/browser', async (req, res) => {
  await requireOwner(req, res)
  res.json({ available: browser.available })
})
app.get('/v1/browser/:id/frames', async (req, res) => {
  await requireOwner(req, res)
  const key = id.parse(req.params.id)
  if (!(await store.read(key))?.browserUrl) throw new Problem(404, 'Misión sin navegador.')
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }).flushHeaders()
  const end = Date.now() + 20_000
  let seen = 0
  while (!res.destroyed && Date.now() < end) {
    try {
      const frame = await browser.snapshot(key)
      if (frame.revision !== seen) {
        if (!emit(res, 'frame', frame)) break
        seen = frame.revision
      }
      if (frame.phase === 'finished') break
    } catch (error) {
      if (!(error instanceof Problem) || ![404, 409].includes(error.status)) break
    }
    await new Promise(resolve => setTimeout(resolve, 750))
  }
  res.end()
})
app.post('/v1/browser/:id/action', async (req, res) => {
  await requireOwner(req, res)
  const key = id.parse(req.params.id)
  const mission = await store.read(key)
  if (!mission?.browserUrl || terminal(mission) || Date.now() - mission.createdAt >= 600_000) throw new Problem(409, 'Misión de navegador no activa.')
  res.json(await browser.action(key, 'user', browserAction.parse(req.body)))
})
app.use('/v1/claude', async (req, res, next) => {
  await requireOwner(req, res)
  next()
})
app.get('/internal/claude/health', async (_req, res) => {
  const status = await claude.status()
  res.status(status.available ? 204 : 503).end()
})
app.get('/v1/claude', async (_req, res) => { res.json(await claude.status()) })
app.post('/v1/claude/start', async (_req, res) => { const status = await claude.start(); modelCatalog.invalidate(); res.json(status) })
app.post('/v1/claude/disconnect', async (_req, res) => { const status = await claude.disconnect(); modelCatalog.invalidate(); res.json(status) })
app.post('/v1/claude/code', async (req, res) => {
  const data = req.body
  req.body = undefined
  await claude.submit(data)
  modelCatalog.invalidate()
  res.status(202).json({ state: 'connecting' })
})
app.get('/v1/automations', async (_req, res) => { res.json((await automations.list()).map(exposedRule)) })
app.get('/v1/agenda', async (_req, res) => {
  const [rules, recent, pendingEmail] = await Promise.all([automations.list(), automations.history(), automations.pendingEmail()])
  res.json({ next: rules.map(exposedRule).filter(r => r.nextAt !== null).sort((a, b) => a.nextAt! - b.nextAt!), recent, pendingEmail })
})
app.post('/v1/automations', async (req, res) => {
  const { rule, newKey } = await automations.save(ruleInput.parse(req.body))
  res.status(201).json({ rule: exposedRule(rule), ...(newKey ? { signingKey: newKey } : {}) })
})
app.post('/v1/automations/:id/edit', async (req, res) => {
  const { rule, newKey } = await automations.save(ruleInput.parse(req.body), ruleId.parse(req.params.id), true)
  res.json({ rule: exposedRule(rule), ...(newKey ? { signingKey: newKey } : {}) })
})
app.post('/v1/automations/:id/state', async (req, res) => {
  const { active } = z.object({ active: z.boolean() }).strict().parse(req.body)
  res.json(exposedRule(await automations.enable(ruleId.parse(req.params.id), active)))
})
app.post('/v1/automations/:id/delete', async (req, res) => {
  await automations.remove(ruleId.parse(req.params.id))
  res.json({ deleted: true })
})
app.post('/v1/agenda/:id/email', async (req, res) => {
  const { choice } = z.object({ choice: z.enum(['approve', 'reject']) }).strict().parse(req.body)
  res.json(await automations.resolveEmail(eventKey.parse(req.params.id), choice))
})
app.post('/hooks/v1/:id', express.raw({ type: 'application/json', limit: '16kb', inflate: false }), async (req, res) => {
  if (!Buffer.isBuffer(req.body)) throw new Problem(415, 'Se requiere application/json sin compresión.')
  await automations.webhook(ruleId.parse(req.params.id), req.get('X-Nexo-Timestamp') ?? '', req.get('X-Nexo-Event') ?? '',
    req.body, req.get('X-Nexo-Signature') ?? '')
  res.status(202).end()
})
const job = z.object({ ruleId, revision: z.number().int().positive(), key: z.union([eventId, z.number().int().nonnegative()]) }).strict()
app.post('/internal/automation/task', express.json({ limit: '4kb' }), async (req, res) => {
  const input = job.parse(req.body)
  if (typeof input.key !== 'number') throw new Problem(400, 'Se requiere un disparo programado.')
  await automations.process(input)
  res.status(204).end()
})
app.post('/internal/automation/pubsub', express.json({ limit: '8kb' }), async (req, res) => {
  const data = z.object({ message: z.object({ data: z.string().min(1) }) }).parse(req.body).message.data
  let json: unknown
  try { json = JSON.parse(Buffer.from(data, 'base64').toString('utf8')) } catch { throw new Problem(400, 'Evento no válido.') }
  const input = job.parse(json)
  if (typeof input.key !== 'string') throw new Problem(400, 'Se requiere un evento de webhook.')
  await automations.process(input)
  res.status(204).end()
})
app.post('/internal/automation/tick', async (_req, res) => {
  await automations.sweep()
  res.status(204).end()
})
app.get('/v1/missions', async (_req, res) => {
  res.json((await store.list()).map(({ id, goal, state, createdAt, decisions, block }) => ({
    id, goal, state, createdAt, pending: ['waiting', 'running'].includes(state) ? decisions.filter(d => !d.choice).length + Number(!!block) : 0,
    blocked: !!block,
  })))
})
app.post('/v1/missions', async (req, res) => {
  const key = z.string().min(16).max(120).parse(req.get('Idempotency-Key'))
  const config = input.parse(req.body)
  const defaultModel = (await modelCatalog.list()).default
  const modelId = config.model ?? (config.execution?.provider === 'claude' ? 'claude' : defaultModel)
  const selected = await modelCatalog.resolve(modelId)
  if (config.execution && config.execution.provider !== (selected.provider === 'claude' ? 'claude' : 'gemini')) {
    throw new Problem(400, 'El modelo seleccionado no coincide con el proveedor de ejecución.')
  }
  if (config.browserUrl && selected.provider === 'claude') throw new Problem(400, 'El operador de navegador no admite Claude.')
  if (config.browserUrl) {
    await requireOwner(req, res)
    if (!browser.available) throw new Problem(503, 'Operador de navegador no configurado.')
    const target = new URL(config.browserUrl)
    if (target.username || target.password || target.search || target.port) throw new Problem(400, 'URL no válida para el navegador.')
  }
  if (selected.provider === 'claude') {
    await requireOwner(req, res)
    const status = await claude.status()
    if (!status.canSubmit || !['connected', 'quota_exhausted'].includes(status.state)) throw new Problem(409, 'Conecta Claude antes de crear la misión.')
  }
  const mission = await engine.create(key, {
    ...config,
    model: modelId,
    execution: selected.provider === 'claude'
      ? config.execution?.provider === 'claude' ? config.execution : { provider: 'claude' }
      : { provider: 'gemini' },
  })
  await schedule(mission)
  res.status(202).set('Location', '/v1/missions/' + mission.id).json(summary(mission))
})
app.get('/v1/missions/:id', async (req, res) => {
  const mission = await store.read(id.parse(req.params.id))
  if (!mission) throw new Problem(404, 'Misión inexistente.')
  res.set('Cache-Control', 'private, no-store').json(summary(mission))
})
app.post('/v1/missions/:id/cancel', async (req, res) => { res.json(summary(await engine.cancel(id.parse(req.params.id)))) })
app.get('/v1/missions/:id/outputs/:sha256', async (req, res) => {
  await requireOwner(req, res)
  const text = await engine.readOutput(id.parse(req.params.id), id.parse(req.params.sha256))
  res.set('Cache-Control', 'private, no-store').attachment('resultado.txt').type('text/plain; charset=utf-8').send(text)
})
app.post('/v1/missions/:id/retry', async (req, res) => {
  await requireOwner(req, res)
  const mission = await engine.retry(id.parse(req.params.id))
  await schedule(mission)
  res.json(summary(mission))
})
app.post('/v1/missions/:id/chat', async (req, res) => {
  const key = id.parse(req.params.id)
  if ((await store.read(key))?.execution?.provider === 'claude') await requireOwner(req, res)
  const { text } = z.object({ text: z.string().trim().min(1).max(900) }).strict().parse(req.body)
  res.json(summary(await engine.chat(key, text)))
})
app.post('/v1/decisions/:id/resolve', async (req, res) => {
  const [missionId, step] = decisionId.parse(req.params.id).split('.')
  const { choice, version } = z.object({ choice: z.enum(['approve', 'reject']), version: z.number().int().positive() }).strict().parse(req.body)
  const mission = await engine.resolve(missionId, step, version, choice)
  await schedule(mission)
  res.json(summary(mission))
})

function emit(res: Response, type: string, data: unknown, sequence?: number) {
  return res.write((sequence === undefined ? '' : `id: ${sequence}\n`) + `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)
}

const threadId = z.uuid()
const conversationProvider = z.enum(['gemini', 'claude'])
async function threadMission(thread: string, turn: number, goal: string, provider: z.infer<typeof conversationProvider>, fallbackCents?: number, project?: Mission['project']) {
  const mission = await engine.create(`thread:${thread}:${turn}`, { goal, threadId: thread,
    ...(project ? { project } : {}),
    execution: provider === 'claude' ? { provider, ...(fallbackCents ? { fallbackCents } : {}) } : { provider } })
  await schedule(mission)
  return mission
}
app.use('/v1/threads', async (req, res, next) => { await requireOwner(req, res); next() })
app.get('/v1/threads', async (_req, res) => { res.json(await threads.list()) })
app.get('/v1/threads/:id', async (req, res) => {
  const thread = await threads.read(threadId.parse(req.params.id))
  if (!thread) throw new Problem(404, 'Conversación inexistente.')
  res.json({ ...thread, active: undefined })
})
app.get('/v1/threads/:id/artifacts/:version/:operation', async (req, res, next) => {
  const operation = req.params.operation
  if (operation !== 'preview' && operation !== 'download') return next()
  const version = z.coerce.number().int().min(1).max(12).parse(req.params.version)
  const artifact = await threads.readArtifact(threadId.parse(req.params.id), version)
  if (!artifact) throw new Problem(404, 'Versión inexistente.')
  if (operation === 'download') res.attachment('nexo-artefacto-v' + version + '.html')
  res.set(previewHeaders).type('html').send('blocks' in artifact ? prototypeHtml(artifact) : previewHtml(artifact))
})
app.post('/v1/threads/:id/artifacts/restore', async (req, res) => {
  const { version } = z.object({ version: z.number().int().min(1).max(12) }).strict().parse(req.body)
  const thread = await threads.restoreArtifact(threadId.parse(req.params.id), version)
  res.json({ ...thread, active: undefined })
})
app.post('/v1/threads/:id/mission', async (req, res) => {
  const key = threadId.parse(req.params.id)
  const { provider, fallbackCents } = z.object({ provider: conversationProvider, fallbackCents: z.number().int().min(10).max(10000).optional() }).strict().parse(req.body)
  const thread = await threads.read(key)
  const index = thread?.messages.findLastIndex(message => message.role === 'user') ?? -1
  if (!thread || index < 0) throw new Problem(404, 'Conversación inexistente.')
  if (thread.active && thread.active.until > Date.now()) throw new Problem(409, 'Espera a que termine la respuesta.')
  const existing = thread.messages.slice(index + 1).find(message => message.missionId)?.missionId
  const mission = existing ? await store.read(existing) : await threadMission(key, index + 1, thread.messages[index].text, provider, fallbackCents)
  if (!mission) throw new Problem(404, 'Misión inexistente.')
  const updated = await threads.link(key, mission.id)
  res.json({ mission: summary(mission), thread: { ...updated, active: undefined } })
})
app.post('/v1/threads/:id/messages', async (req, res) => {
  const key = threadId.parse(req.params.id)
  const { text, provider, fallbackCents } = z.object({
    text: z.string().trim().min(1).max(900), provider: conversationProvider, fallbackCents: z.number().int().min(10).max(10000).optional(),
  }).strict().parse(req.body)
  const { token, messages, turn } = await threads.begin(key, provider, text)
  res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no', 'Cache-Control': 'private, no-store' }).flushHeaders()
  const disconnect = new AbortController()
  res.on('close', () => disconnect.abort())
  if (res.destroyed) disconnect.abort()
  const signal = AbortSignal.any([disconnect.signal, AbortSignal.timeout(334_000)])
  const send = (event: string, data: unknown) => { if (!res.destroyed) emit(res, event, data) }
  const stream = conversationOutput(delta => send('delta', delta), () => send('artifact.pending', true), html => send('artifact.draft', html))
  const heartbeat = setInterval(() => { if (!res.destroyed) res.write(': keepalive\n\n') }, 8000)
  try {
    const response = provider === 'claude'
      ? { text: await claude.ask(conversationInstruction, { messages }, false, stream.push, true, signal), sources: [] }
      : await gemini.converse(conversationInstruction, messages, stream.push, signal)
    const { escalate, answer, chart, artifact, project } = stream.finish(response.text)
    if (escalate && !signal.aborted) {
      const mission = await threadMission(key, turn, text, provider, fallbackCents, project)
      await threads.finish(key, token, { role: 'assistant', text: 'Misión creada.', missionId: mission.id })
      send('mission', summary(mission))
    } else {
      if (!answer || signal.aborted) throw new Problem(502, 'No se completó la respuesta.')
      const result = { text: answer, ...(chart ? { chart } : {}), ...(response.sources.length ? { sources: response.sources } : {}) }
      const thread = await threads.finish(key, token, { role: 'assistant', ...result }, artifact)
      send('answer', thread.messages.at(-1))
    }
  } catch (error) {
    const message = error instanceof Problem ? error.message : 'No se pudo completar la respuesta.'
    await threads.finish(key, token, { role: 'assistant', text: message, failed: true }).catch(() => {})
    send('error', message)
  } finally { clearInterval(heartbeat); res.end() }
})

app.get('/v1/missions/:id/events', async (req, res) => {
  const missionId = id.parse(req.params.id)
  let mission = await store.read(missionId)
  if (!mission) throw new Problem(404, 'Misión inexistente.')
  let from = Math.min(mission.events.length, Math.max(0, Number(req.get('Last-Event-ID')) || 0))
  res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no', 'Cache-Control': 'private, no-store' }).flushHeaders()
  const stopAt = Date.now() + 35_000
  let heartbeatAt: number | undefined
  let initial = true
  while (!res.destroyed) {
    const changes = mission.events.filter(e => e.id > from)
    if (changes.length) {
      for (const e of changes) if (!emit(res, e.type, e, e.id)) return res.end()
      from = changes.at(-1)!.id
    }
    if (initial || changes.length || heartbeatAt !== mission.activity?.heartbeatAt) {
      initial = false
      heartbeatAt = mission.activity?.heartbeatAt
      if (!emit(res, 'snapshot', summary(mission))) return res.end()
    } else res.write(': keepalive\n\n')
    if (Date.now() >= stopAt) break
    await delay(2500)
    if (res.destroyed) break
    const fresh = await store.read(missionId)
    if (!fresh) break
    mission = fresh
  }
  res.end()
})

async function workAndSchedule(missionId: string) {
  await engine.work(missionId)
  const mission = await store.read(missionId)
  if (mission) await schedule(mission)
}
app.post('/internal/mission', express.json({ limit: '4kb' }), async (req, res) => {
  const target = z.object({ id }).strict().parse(req.body)
  await workAndSchedule(target.id)
  res.status(204).end()
})
app.post('/internal/tick', async (_req, res) => {
  await eachConcurrent(await store.due(Date.now()), 4, workAndSchedule)
  res.status(204).end()
})

app.use(express.static(resolve(process.env.NEXO_WEB_DIR ?? 'web'), { index: 'index.html' }))

const handleError: ErrorRequestHandler = (err: unknown, _req, res, next) => {
  if (res.headersSent) return next(err)
  if (err instanceof Problem) { res.status(err.status).json({ error: err.message }); return }
  if (err instanceof z.ZodError || (err instanceof SyntaxError && 'status' in err)) {
    res.status(400).json({ error: 'Solicitud no válida.' }); return
  }
  if (err instanceof Error && 'status' in err && err.status === 413) { res.status(413).json({ error: 'Solicitud demasiado grande.' }); return }
  const code = err instanceof Error && 'code' in err && typeof err.code === 'number' ? err.code : undefined
  console.error(JSON.stringify({ message: 'Error en la operación API.', ...(code !== undefined ? { upstreamCode: code } : {}) }))
  if (code !== undefined && [4, 10, 14].includes(code)) { res.status(503).set('Retry-After', '2').json({ error: 'Servicio temporalmente no disponible.' }); return }
  res.status(500).json({ error: 'La operación no se pudo completar.' })
}
app.use(handleError)
app.listen(Number(process.env.PORT ?? 8080))
