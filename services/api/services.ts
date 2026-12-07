import type { Response } from 'express'
import express from 'express'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { eventId,ruleId } from './automation-types.ts'
import { Automations,FirestoreAutomations,GoogleTriggers,MemoryAutomations,type TriggerJob } from './automations.ts'
import { browserUrl,BrowserWorker,operate } from './browser.ts'
import { FullBrowserLogin } from './browser-full-login.ts'
import { wantsLogin } from './browser-intent.ts'
import { Canvases } from './canvas.ts'
import { ClaudeWorker,CodeSubscriptionModel,execution,FallbackBudget,SubscriptionModel } from './claude.ts'
import type { Config } from './config.ts'
import { Threads } from './conversation.ts'
import { ProjectEmail } from './email.ts'
import { Engine } from './engine.ts'
import { startInProcessMissionTick } from './local-scheduler.ts'
import { MissionTasks } from './mission-tasks.ts'
import { Problem,stepIdPattern,terminal,type Mission } from './mission.ts'
import { ModelCatalog,vertexModels } from './model-catalog.ts'
import { AnthropicVertex,OpenAIOnVertex,Vertex,type Model } from './model.ts'
import { GcsOutputStore,MemoryOutputStore } from './outputs.ts'
import { Owner } from './owner.ts'
import { ProjectDelivery } from './project-delivery.ts'
import { ProjectWorkspace } from './project.ts'
import { researchFootballPrices } from './price-research.ts'
import { ScriptedModel } from './scripted-model.ts'
import { GcsSiteObjects } from './site-release.ts'
import { FirestoreStore,MemoryStore } from './store.ts'
import { SettingsStore } from './user-settings.ts'
import { Workspace } from './workspace.ts'

export function createServices(config: Config) {
  const { project, storeMode, modelMode, authConfig, memoryMode, scriptedMode, localMode, localAccess } = config
  const store = memoryMode ? new MemoryStore() : new FirestoreStore(project)
  const settings = new SettingsStore(config)

  const threads = new Threads(project, memoryMode)

  const gemini = new Vertex(project, 'gemini-2.5-flash', 'europe-west1')

  const geminiCode = new Vertex(project, 'gemini-2.5-pro', 'europe-west1')

  const owner = new Owner(config.env.NEXO_OWNER_IAP_AUDIENCE, undefined, authConfig.allowedEmails)

  const claude = new ClaudeWorker(config.env.NEXO_CLAUDE_URL, config.env.NEXO_CLAUDE_AUDIENCE,
    config.env.NEXO_ENABLE_CLAUDE_CODES === 'true' && !!config.env.NEXO_OWNER_IAP_AUDIENCE, config.env.NEXO_CLAUDE_CA_PEM)

  const fallbackBudget = new FallbackBudget(project, Number(config.env.NEXO_CLAUDE_MONTHLY_FALLBACK_CENTS ?? 0))

  const browser = new BrowserWorker(config.env.NEXO_BROWSER_URL, config.env.NEXO_BROWSER_CA_PEM,
    config.env.NEXO_BROWSER_AUDIENCE, config.env.NEXO_BROWSER_HMAC_KEY)
  const fullLogin = new FullBrowserLogin(new BrowserWorker(config.env.NEXO_BROWSER_HMAC_KEY ? config.env.NEXO_BROWSER_FULL_URL : undefined,
    config.env.NEXO_BROWSER_FULL_CA_PEM, 'nexo-agente-browser-worker', config.env.NEXO_BROWSER_HMAC_KEY))

  const vertexConfigs = vertexModels.map(candidate => candidate.model === 'claude-haiku-5-5'
    ? { ...candidate, location: config.env.NEXO_ANTHROPIC_VERTEX_LOCATION ?? 'global' }
    : candidate)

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

  const workspaceBucket = config.env.NEXO_WORKSPACE_BUCKET

  const projectObjects = workspaceBucket ? new GcsSiteObjects(workspaceBucket) : undefined

  const projectWorkspace = new ProjectWorkspace(new Workspace(config.env.NEXO_WORKSPACE_ENDPOINT, config.env.NEXO_WORKSPACE_IMAGE),
    projectObjects)

  const projectDelivery = workspaceBucket && projectObjects && browser.available && config.env.NEXO_PROJECT_DELIVERY === 'true'
    ? new ProjectDelivery(projectWorkspace, browser, projectObjects, workspaceBucket) : undefined

  const outputBucket = config.env.NEXO_OUTPUT_BUCKET ?? 'nexo-agente-artifacts-' + project
  const memoryOutputs = memoryMode ? new MemoryOutputStore() : undefined
  const outputs = memoryOutputs ?? new GcsOutputStore(outputBucket)
  const purgeMission = (missionId: string) => store.purge(missionId, async workspace => {
    if (memoryOutputs) { memoryOutputs.eraseMission(missionId); return }
    await new GcsSiteObjects(outputBucket).erasePrefix('outputs/' + missionId + '/')
    if (workspace) await projectObjects?.erasePrefix('workspaces/' + missionId + '/')
  })
  const engine = new Engine(store, selectModel,
    Date.now, async (mission, signal) => {
      if (Date.now() - mission.createdAt >= 600_000) throw new Problem(410, 'La sesión del navegador ha caducado.')
      if (wantsLogin(mission.goal) && await fullLogin.available())
        return fullLogin.open(mission.id, mission.userId, mission.browserUrl!, signal)
      return operate(browser, selectModel(mission), mission.id, mission.browserUrl!, mission.goal, signal)
    }, projectWorkspace, projectDelivery, mission => mission.execution?.provider === 'claude'
      ? { model: new CodeSubscriptionModel(claude, geminiCode, mission), provider: 'claude' }
      : { model: selectModel(mission), provider: 'gemini' },
    outputs, scriptedMode ? undefined : (id, signal) => researchFootballPrices(id, browser, gemini, signal))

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
    const preference = await settings.readModel(modelCatalog.defaultModel)
    const provider = input.execution?.provider ?? (preference.provider === 'claude' ? 'claude' : 'gemini')
    const model = provider === 'claude' ? 'claude' : preference.vertexModel
    const mission = await engine.create(key, { ...input, model, execution: input.execution ?? { provider } })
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
    if (!res.locals.ownerVerified) await owner.require(req.get('X-Goog-IAP-JWT-Assertion'))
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
    design: z.literal(true).optional(),
  }).strict().refine(value => (value.recipe || !value.params) && (!value.browserUrl || (!value.recipe && value.execution?.provider !== 'claude')) &&
    (!value.design || (!value.project && !value.browserUrl && !value.recipe)))

  const job = z.object({ ruleId, revision: z.number().int().positive(), key: z.union([eventId, z.number().int().nonnegative()]) }).strict()

  function emit(res: Response, type: string, data: unknown, sequence?: number) {
    return res.write((sequence === undefined ? '' : `id: ${sequence}\n`) + `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  const threadId = z.uuid()

  const conversationProvider = z.enum(['gemini', 'claude'])

  async function threadMission(thread: string, turn: number, goal: string, provider: z.infer<typeof conversationProvider>, fallbackCents?: number, project?: Mission['project']) {
    const mission = await engine.create(`thread:${thread}:${turn}`, { goal, threadId: thread,
      ...(project ? { project } : {}),
      model: provider === 'claude' ? 'claude' : (await settings.readModel(modelCatalog.defaultModel)).vertexModel,
      execution: provider === 'claude' ? { provider, ...(fallbackCents ? { fallbackCents } : {}) } : { provider } })
    await schedule(mission)
    return mission
  }

  async function workAndSchedule(missionId: string) {
    await engine.work(missionId)
    const mission = await store.read(missionId)
    if (mission) await schedule(mission)
  }
  return { config, project, storeMode, modelMode, authConfig, memoryMode, scriptedMode, localMode, localAccess, store, settings, threads, gemini, geminiCode, owner, claude, fallbackBudget, browser, fullLogin, vertexConfigs, modelCatalog, scripted, modelInstances, selectModel, canvases, workspaceBucket, projectObjects, projectWorkspace, projectDelivery, engine, missionTasks, localRuns, schedule, localAutomationProcess, localTriggers, automations, requireOwner, id, decisionId, input, job, emit, threadId, conversationProvider, threadMission, workAndSchedule, purgeMission }
}
export type ApiContext = ReturnType<typeof createServices>
