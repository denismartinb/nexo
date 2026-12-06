import type { Response } from 'express'
import { createHash } from 'node:crypto'
import express from 'express'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { Accounts } from './accounts.ts'
import { Audit } from './audit.ts'
import { eventId,ruleId } from './automation-types.ts'
import { Automations,FirestoreAutomations,GoogleTriggers,MemoryAutomations,type TriggerJob } from './automations.ts'
import { browserUrl,BrowserWorker,operate } from './browser.ts'
import { persistBrowserCapture } from './browser-captures.ts'
import { Canvases } from './canvas.ts'
import { ClaudeWorker,CodeSubscriptionModel,execution,FallbackBudget,SubscriptionModel } from './claude.ts'
import type { Config } from './config.ts'
import { Threads } from './conversation.ts'
import { ProjectEmail } from './email.ts'
import { Engine } from './engine.ts'
import { startInProcessMissionTick } from './local-scheduler.ts'
import { MissionTasks } from './mission-tasks.ts'
import { event,Problem,stepIdPattern,terminal,type Mission } from './mission.ts'
import { ModelCatalog,findVertexModel,vertexModels } from './model-catalog.ts'
import { AnthropicVertex,OpenAIOnVertex,Vertex,type Model } from './model.ts'
import { traceMission, withModelUsage } from './observability.ts'
import { GcsOutputStore,MemoryOutputStore } from './outputs.ts'
import { Owner } from './owner.ts'
import { ProjectDelivery } from './project-delivery.ts'
import { ProjectWorkspace } from './project.ts'
import { ScriptedModel } from './scripted-model.ts'
import { GcsSiteObjects } from './site-release.ts'
import { FirestoreStore,MemoryStore } from './store.ts'
import { StorageQuota } from './storage-quota.ts'
import { currentUser, identityUidPrefix } from './user-context.ts'
import { UsageStore } from './usage.ts'
import { SettingsStore } from './user-settings.ts'
import { Workspace } from './workspace.ts'

export function createServices(config: Config) {
  const { project, storeMode, modelMode, authConfig, memoryMode, scriptedMode, localMode, localAccess } = config
  const observed = config.env.NEXO_COLLECTION_PREFIX === 'agente_'
  const store = memoryMode ? new MemoryStore() : new FirestoreStore(project, undefined, observed)
  const usage = new UsageStore(config)
  const storageQuota = new StorageQuota(config)
  const settings = new SettingsStore(config)
  const audit = new Audit(config)

  const threads = new Threads(project, memoryMode)

  const gemini = new Vertex(project, 'gemini-2.5-flash', 'europe-west1')

  const geminiCode = new Vertex(project, 'gemini-2.5-pro', 'europe-west1')

  const owner = new Owner(config.env.NEXO_OWNER_IAP_AUDIENCE, undefined, authConfig.allowedEmails)

  const claude = new ClaudeWorker(config.identityMode ? undefined : config.env.NEXO_CLAUDE_URL, config.env.NEXO_CLAUDE_AUDIENCE,
    config.env.NEXO_ENABLE_CLAUDE_CODES === 'true' && !!config.env.NEXO_OWNER_IAP_AUDIENCE, config.env.NEXO_CLAUDE_CA_PEM)

  const fallbackBudget = new FallbackBudget(project, Number(config.env.NEXO_CLAUDE_MONTHLY_FALLBACK_CENTS ?? 0))

  const captures = observed && config.env.NEXO_BROWSER_CAPTURE_BUCKET ? new GcsSiteObjects(config.env.NEXO_BROWSER_CAPTURE_BUCKET) : undefined
  const browser = new BrowserWorker(config.identityMode ? undefined : config.env.NEXO_BROWSER_URL, config.env.NEXO_BROWSER_CA_PEM,
    config.env.NEXO_BROWSER_AUDIENCE, config.env.NEXO_BROWSER_HMAC_KEY,
    captures ? (id, frame) => persistBrowserCapture(captures, id, frame) : undefined)

  const configureVertex = (candidate: (typeof vertexModels)[number]) => candidate.publisher === 'anthropic' && /^(claude-opus|claude-haiku)-5-5$/.test(candidate.model)
    ? { ...candidate, location: config.env.NEXO_ANTHROPIC_VERTEX_LOCATION ?? 'global' }
    : candidate
  const vertexConfigs = vertexModels.map(configureVertex)

  const modelCatalog = new ModelCatalog({ project, claudeStatus: () => claude.status(), scripted: scriptedMode, candidates: vertexConfigs })
  const identityModel = scriptedMode
    ? { id: 'scripted', label: 'Proveedor de pruebas', provider: 'vertex' as const, available: true }
    : { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 · Vertex', provider: 'vertex' as const, available: true }
  const publicModel = config.identityMode ? identityModel : undefined

  const scripted = scriptedMode ? new ScriptedModel() : undefined

  const modelInstances = new Map<string, Model>([['gemini-2.5-flash', gemini]])

  async function recordCost(id: string, micros: number) {
    if (!observed || !Number.isFinite(micros) || micros <= 0) return
    await store.change(id, mission => {
      if (mission) {
        event(mission, 'usage.updated')
        mission.events.at(-1)!.costDeltaUsd = micros / 1_000_000
      }
      return { value: undefined, mission }
    }).catch(() => console.warn(JSON.stringify({ event: 'usage.telemetry_failed' })))
  }

  function selectModel(mission: Mission): Model {
    const id = mission.model ?? (mission.execution?.provider === 'claude' ? 'claude' : scriptedMode ? 'scripted' : 'gemini-2.5-flash')
    if (id === 'claude') return new SubscriptionModel(claude, gemini, fallbackBudget, mission)
    if (id === 'scripted' && scripted) return scripted
    const candidate = findVertexModel(id)
    if (!candidate) throw new Problem(400, 'El modelo de la misión no está configurado.')
    const config = configureVertex(candidate)
    if (mission.userId.startsWith(identityUidPrefix) && id === identityModel.id)
      return new AnthropicVertex({ project, model: config.model, location: config.location,
        meter: (input, output) => usage.begin(mission, input, output, micros => recordCost(mission.id, micros)) })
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

  const workspaceBucket = config.env.NEXO_WORKSPACE_BUCKET

  const workspaceObjects = workspaceBucket ? new GcsSiteObjects(workspaceBucket) : undefined
  const projectObjects = workspaceObjects ? {
    read: workspaceObjects.read.bind(workspaceObjects),
    async put(name: string, data: string, type: string, generation: string) {
      const id = /^workspaces\/([a-f0-9]{64})\//.exec(name)?.[1]
      const mission = id ? await store.read(id) : undefined
      if (!mission) throw new Problem(404, 'Misión inexistente.')
      await storageQuota.reserve(mission.userId, workspaceBucket + '/' + name, Buffer.byteLength(data))
      return workspaceObjects.put(name, data, type, generation)
    },
  } : undefined

  const projectWorkspace = new ProjectWorkspace(new Workspace(config.env.NEXO_WORKSPACE_ENDPOINT, config.env.NEXO_WORKSPACE_IMAGE),
    projectObjects)

  const projectDelivery = workspaceBucket && projectObjects && browser.available && config.env.NEXO_PROJECT_DELIVERY === 'true'
    ? new ProjectDelivery(projectWorkspace, browser, projectObjects, workspaceBucket) : undefined

  const outputBucket = config.env.NEXO_OUTPUT_BUCKET ?? 'nexo-agente-artifacts-' + project
  const outputs = memoryMode ? new MemoryOutputStore() : new GcsOutputStore(outputBucket)
  const engine = new Engine(store, selectModel,
    Date.now, (mission, signal) => {
      if (Date.now() - mission.createdAt >= 600_000) throw new Problem(410, 'La sesión del navegador ha caducado.')
      return operate(browser, selectModel(mission), mission.id, mission.browserUrl!, mission.goal, signal)
    }, projectWorkspace, projectDelivery, mission => mission.userId.startsWith(identityUidPrefix)
      ? { model: selectModel(mission), provider: 'gemini' }
      : { model: new CodeSubscriptionModel(claude, geminiCode, mission), provider: 'claude' }, {
    read: outputs.read.bind(outputs),
    async put(id, step, text) {
      const mission = await store.read(id)
      if (!mission) throw new Problem(404, 'Misión inexistente.')
      const digest = createHash('sha256').update(text).digest('hex')
      await storageQuota.reserve(mission.userId, outputBucket + '/outputs/' + id + '/' + step + '/' + digest, Buffer.byteLength(text))
      return outputs.put(id, step, text)
    },
  }, audit, config.env.NEXO_APPROVAL_HMAC_KEY)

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

  const routineStore = memoryMode ? new MemoryAutomations(scriptedMode) : new FirestoreAutomations(project)
  const accounts = new Accounts(config, settings, usage, storageQuota, audit, store instanceof MemoryStore && routineStore instanceof MemoryAutomations &&
    outputs instanceof MemoryOutputStore ? { missions: store, routines: routineStore, outputs } : undefined)
  const automations = new Automations(routineStore, { async create(key, input) {
    const publicRoutine = currentUser()?.uid.startsWith(identityUidPrefix)
    if (publicRoutine && input.execution?.provider === 'claude') throw new Problem(400, 'La cuenta personal de Claude no está disponible.')
    const model = publicRoutine ? identityModel.id : input.execution?.provider === 'claude' ? 'claude' : (await modelCatalog.list()).default
    const mission = await engine.create(key, { ...input, model })
    await schedule(mission)
    return mission
  } }, memoryMode ? localTriggers : new GoogleTriggers(), new ProjectEmail(config.env.NEXO_EMAIL_SECRET))

  if (memoryMode) {
    localAutomationProcess = job => automations.process(job)
    startInProcessMissionTick(() => engine.tick())
    const scheduler = setInterval(() => {
      void automations.sweep().catch(() => console.warn(JSON.stringify({ event: 'automation.local_scheduler_failed' })))
    }, 1000)
    scheduler.unref()
  }

  const requireOwner = async (req: express.Request, res: express.Response) => {
    if (!res.locals.ownerVerified && !(config.identityMode && res.locals.user)) await owner.require(req.get('X-Goog-IAP-JWT-Assertion'))
  }

  const id = z.string().regex(/^[a-f0-9]{64}$/)

  const decisionId = z.string().regex(new RegExp('^[a-f0-9]{64}\\.' + stepIdPattern + '$'))

  const input = z.object({
    goal: z.string().trim().min(1).max(2000),
    recipe: z.literal('review-brief').optional(),
    params: z.record(z.string(), z.string().trim().min(1).max(200)).optional(),
    model: z.string().trim().min(1).max(100).optional(),
    execution: execution.optional(),
    browserUrl: browserUrl.optional(),
    project: z.enum(['web']).optional(),
  }).strict().refine(value => (value.recipe || !value.params) && (!value.browserUrl || (!value.recipe && value.execution?.provider !== 'claude')))

  const job = z.object({ ruleId, revision: z.number().int().positive(), key: z.union([eventId, z.number().int().nonnegative()]) }).strict()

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

  async function workAndSchedule(missionId: string) {
    const work = async () => {
      await engine.work(missionId)
      const mission = await store.read(missionId)
      if (mission) await schedule(mission)
    }
    if (observed) await traceMission(project, missionId, () => withModelUsage(async (model, input, output) => {
      const configured = config.vertexRates[model]
      const rates = configured ?? (model === 'claude-opus-5-5' ? {
        input: Number(config.env.NEXO_OPUS_INPUT_MICROS_PER_TOKEN),
        output: Number(config.env.NEXO_OPUS_OUTPUT_MICROS_PER_TOKEN),
      } : undefined)
      if (rates) await recordCost(missionId, input * rates.input + output * rates.output)
    }, work), !memoryMode)
    else await work()
  }
  return { config, project, storeMode, modelMode, authConfig, memoryMode, scriptedMode, localMode, localAccess, store, audit, usage, settings, accounts, threads, gemini, geminiCode, owner, claude, fallbackBudget, browser, vertexConfigs, modelCatalog, publicModel, scripted, modelInstances, selectModel, canvases, workspaceBucket, projectObjects, projectWorkspace, projectDelivery, engine, missionTasks, localRuns, schedule, localAutomationProcess, localTriggers, automations, requireOwner, id, decisionId, input, job, emit, threadId, conversationProvider, threadMission, workAndSchedule }
}
export type ApiContext = ReturnType<typeof createServices>
