import type { Response } from 'express'
import express from 'express'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { eventId,ruleId } from './automation-types.ts'
import { Automations,FirestoreAutomations,GoogleTriggers,MemoryAutomations,type TriggerJob } from './automations.ts'
import { browserUrl,BrowserWorker,operate } from './browser.ts'
import { Canvases } from './canvas.ts'
import { ClaudeWorker,CodeSubscriptionModel,execution,FallbackBudget,SubscriptionModel } from './claude.ts'
import type { Config } from './config.ts'
import { Threads } from './conversation.ts'
import { FirestoreConnectionStore, MemoryConnectionStore } from './connectors/connection-store.ts'
import { ConnectorService } from './connectors/connector-service.ts'
import { ConnectorEmailProvider } from './connectors/gmail-email-adapter.ts'
import { MemoryTokenStore, SecretManagerTokenStore } from './connectors/token-store.ts'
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
import { ScriptedModel } from './scripted-model.ts'
import { GcsSiteObjects } from './site-release.ts'
import { FirestoreStore,MemoryStore } from './store.ts'
import { Workspace } from './workspace.ts'

export function createServices(config: Config) {
  const { project, storeMode, modelMode, authConfig, memoryMode, scriptedMode, localMode, localAccess } = config
  const store = memoryMode ? new MemoryStore() : new FirestoreStore(project)

  const threads = new Threads(project, memoryMode)

  const gemini = new Vertex(project, 'gemini-2.5-flash', 'europe-west1')

  const geminiCode = new Vertex(project, 'gemini-2.5-pro', 'europe-west1')

  const owner = new Owner(config.env.NEXO_OWNER_IAP_AUDIENCE, undefined, authConfig.allowedEmails)

  const claude = new ClaudeWorker(config.env.NEXO_CLAUDE_URL, config.env.NEXO_CLAUDE_AUDIENCE,
    config.env.NEXO_ENABLE_CLAUDE_CODES === 'true' && !!config.env.NEXO_OWNER_IAP_AUDIENCE, config.env.NEXO_CLAUDE_CA_PEM)

  const fallbackBudget = new FallbackBudget(project, Number(config.env.NEXO_CLAUDE_MONTHLY_FALLBACK_CENTS ?? 0))

  const browser = new BrowserWorker(config.env.NEXO_BROWSER_URL, config.env.NEXO_BROWSER_CA_PEM)

  const vertexConfigs = vertexModels.map(candidate => candidate.publisher === 'anthropic' && /^(claude-opus|claude-haiku)-5-5$/.test(candidate.model)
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

  const engine = new Engine(store, selectModel,
    Date.now, (mission, signal) => {
      if (Date.now() - mission.createdAt >= 600_000) throw new Problem(410, 'La sesión del navegador ha caducado.')
      return operate(browser, selectModel(mission), mission.id, mission.browserUrl!, mission.goal, signal)
    }, projectWorkspace, projectDelivery, mission => ({ model: new CodeSubscriptionModel(claude, geminiCode, mission), provider: 'claude' }),
    memoryMode ? new MemoryOutputStore() : new GcsOutputStore(config.env.NEXO_OUTPUT_BUCKET ?? 'nexo-agente-artifacts-' + project))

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

  const connectors = new ConnectorService({
    connections: memoryMode ? new MemoryConnectionStore() : new FirestoreConnectionStore(project, config.env),
    tokens: memoryMode ? new MemoryTokenStore() : new SecretManagerTokenStore(project),
    allowDoubles: memoryMode,
    oauth: {
      ...(config.env.NEXO_GOOGLE_OAUTH_CLIENT_ID && config.env.NEXO_GOOGLE_OAUTH_CLIENT_SECRET ? {
        google: {
          clientId: config.env.NEXO_GOOGLE_OAUTH_CLIENT_ID,
          clientSecret: config.env.NEXO_GOOGLE_OAUTH_CLIENT_SECRET,
          ...(config.env.NEXO_GOOGLE_OAUTH_REDIRECT_URI ? { redirectUri: config.env.NEXO_GOOGLE_OAUTH_REDIRECT_URI } : {}),
        },
      } : {}),
      ...(config.env.NEXO_SLACK_OAUTH_CLIENT_ID && config.env.NEXO_SLACK_OAUTH_CLIENT_SECRET ? {
        slack: {
          clientId: config.env.NEXO_SLACK_OAUTH_CLIENT_ID,
          clientSecret: config.env.NEXO_SLACK_OAUTH_CLIENT_SECRET,
          ...(config.env.NEXO_SLACK_OAUTH_REDIRECT_URI ? { redirectUri: config.env.NEXO_SLACK_OAUTH_REDIRECT_URI } : {}),
        },
      } : {}),
      ...(config.env.NEXO_CONNECTOR_STATE_SECRET ? { stateSecret: config.env.NEXO_CONNECTOR_STATE_SECRET } : {}),
    },
  })

  const automations = new Automations(memoryMode ? new MemoryAutomations(scriptedMode) : new FirestoreAutomations(project), { async create(key, input) {
    const model = input.execution?.provider === 'claude' ? 'claude' : (await modelCatalog.list()).default
    const mission = await engine.create(key, { ...input, model })
    await schedule(mission)
    return mission
  } }, memoryMode ? localTriggers : new GoogleTriggers(), new ConnectorEmailProvider(connectors))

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
    await engine.work(missionId)
    const mission = await store.read(missionId)
    if (mission) await schedule(mission)
  }
  return { config, project, storeMode, modelMode, authConfig, memoryMode, scriptedMode, localMode, localAccess, store, threads, connectors, gemini, geminiCode, owner, claude, fallbackBudget, browser, vertexConfigs, modelCatalog, scripted, modelInstances, selectModel, canvases, workspaceBucket, projectObjects, projectWorkspace, projectDelivery, engine, missionTasks, localRuns, schedule, localAutomationProcess, localTriggers, automations, requireOwner, id, decisionId, input, job, emit, threadId, conversationProvider, threadMission, workAndSchedule }
}
export type ApiContext = ReturnType<typeof createServices>
