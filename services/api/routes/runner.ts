import { createHash } from 'node:crypto'
import type { Artifact, MissionMessage, UserStreamEvent } from '@nexo/contracts'
import { buildSince } from '@nexo/contracts/v21'
import { slideRequest } from '../../../packages/contracts/src/slide-request.ts'
import express, { type Express } from 'express'
import { z } from 'zod'
import { Problem, summary } from '../mission.ts'
import { missionInputs } from '../mission-inputs.ts'
import { browserUrl, fullAgentAction } from '../browser.ts'
import { browserTarget } from '../browser-intent.ts'
import { activeAttentionCount, runnerPublicMission, runnerSummary, type RoutineCandidateSource, type RunnerService } from '../runner-service.ts'
import type { Rule } from '../automation-types.ts'
import type { F1Mission, RunnerPurge } from '../runner-store.ts'
import type { ApiContext } from '../services.ts'
import { asUser, requireUserId } from '../user-context.ts'
import { executeArtifactTool } from '../artifacts/tools.ts'
import { sheetApply, canvasPatchApply } from '../artifact-editing.ts'
import { sheetOps, canvasPatch, versionInput } from '../artifacts/editing-schema.ts'
import { isRunnerUserId } from '../../claude-worker/runner-user-id.mjs'
import { checkpointInput, segment, turnInput } from './runner-input.ts'
import { maxRunnerObject, RunnerObjects } from '../runner-objects.ts'
import { deliveryResult, runnerDelivery } from '../runner-delivery.ts'
import { loginBrowserTarget } from '../browser-login-intent.ts'
import { routineInput } from '../routine-schedule.ts'
import { publicComparison, wantsEventPoster, wantsInteractiveProject, wantsVideo } from '../mission-intent.ts'
import { continueKey, legacyHandover, legacyReadOnly } from '../legacy-readonly.ts'
import { userOverrides } from '../roles.ts'
import { respondedModel } from '../model-calls.ts'
import { teamView } from '../../../packages/contracts/src/router.ts'

export const quality = z.enum(['rapida', 'equilibrada', 'maxima'])
const attachments = z.array(z.string().min(1).max(256)).max(20).default([])
const key = z.string().min(16).max(120)
const action = z.enum(['pause', 'resume', 'cancel', 'retry'])

/** P06: modo de `broker.multi` del usuario y modelos que responden en este entorno (sonda de P04). */
/** P09: lectura con JavaScript según `web.render`. Apagada no abre nada; en sombra lee y registra un resumen; encendida devuelve la página. */
export async function runnerRead(flags: ApiContext['flags'], browser: Pick<ApiContext['browser'], 'legacyAvailable' | 'read'>, userId: string, url: string) {
  if (!browser.legacyAvailable) return { mode: 'off' as const }
  return flags.gate('web.render', userId, {
    live: async () => ({ mode: 'on' as const, page: await browser.read(url) }),
    fallback: async () => ({ mode: await flags.mode('web.render', userId) }),
    shadow: async () => {
      const page = await browser.read(url)
      return { host: new URL(page.url).hostname, chars: page.text.length, status: page.status, requests: page.requests }
    },
  })
}

export async function brokerPolicy(flags: ApiContext['flags'], availability: ApiContext['modelAvailability'], userId: string) {
  const mode = await flags.mode('broker.multi', userId)
  // Todos los disponibles: el broker solo elige entre Claude para el bucle (model-choice.ts), pero la segunda opinión
  // del verificador va a Gemini por /internal/gemini, que comprueba esta misma lista (antes, solo Claude: siempre 403).
  const allowed = mode === 'off' ? [] : await availability.available()
  return { mode, allowed }
}

/** P27: el modelo que respondió solo se usa para cobrar si el broker podía usarlo para este usuario (bandera y lista permitida). */
export async function billedModel(flags: ApiContext['flags'], availability: ApiContext['modelAvailability'], userId: string, reported?: string) {
  const responded = respondedModel(reported)
  if (!responded) return undefined
  const policy = await brokerPolicy(flags, availability, userId)
  return policy.mode === 'on' && policy.allowed.includes(responded) ? responded : undefined
}

/** P13: las rutinas del usuario como candidatas (objetivo = lo que hace cada disparo). */
/** P17: una ejecución de rutina con estado encendida no aparece en la lista de misiones, salvo si te necesita. */
export const listed = (mission: F1Mission) => mission.routineState?.mode !== 'on' || activeAttentionCount(mission) > 0
const routineMeasurement = z.strictObject({ name: z.string().trim().min(1).max(60), value: z.number().finite(), unit: z.string().trim().max(12).optional() })
export const routineRecordInput = z.strictObject({
  plan: z.string().trim().min(1).max(4_000).optional(),
  measurements: z.array(routineMeasurement).max(20).optional(),
  report: z.string().trim().min(1).max(4_000),
})

const routineCriteriaInput = z.strictObject({ criteria: z.array(z.string().trim().min(3).max(300)).min(1).max(10) })

export function routineCandidates(uid: string, rules: Rule[]): RoutineCandidateSource[] {
  return rules.filter(rule => rule.userId === uid).map(rule => ({ id: rule.id, userId: rule.userId, title: rule.title, active: rule.active,
    goal: rule.action.kind === 'mission' ? rule.action.goal : rule.action.text, createdAt: rule.createdAt }))
}

export function registerRunner(app: Express, runner: RunnerService, { roles, id, store, config, automations, notifications, createRunnerMission, runnerConnector,
  runnerBrowser, browser, settings, requireOwner, artifacts, projectWorkspace, flags, modelAvailability, router, selfEmail, routineStates, github, teamQualityFor }: ApiContext) {
  const objects = config.memoryMode || config.env.NEXO_RUNNER_ARTIFACT_BUCKET
    ? new RunnerObjects(config.memoryMode ? undefined : config.env.NEXO_RUNNER_ARTIFACT_BUCKET) : undefined
  const purgeObjects = async ({ userId, id }: RunnerPurge) => { await objects?.eraseMission(userId, id) }
  const createInput = z.object({
    goal: z.string().trim().min(1).max(20_000), attachments: z.union([attachments, missionInputs]).default([]),
    quality: quality.optional(), projectId: segment.optional(), project: z.literal('web').optional(), model: z.string().max(100).optional(),
    browserUrl: browserUrl.optional(), contextFrom: segment.optional(),
    execution: z.object({ provider: z.enum(['gemini', 'claude', 'claude-personal']) }).strict().optional(),
  }).strict().refine(value => !value.browserUrl || !value.attachments.length && !value.project && !value.projectId)
  app.post('/v1/missions', async (req, res, next) => {
    let body = req.body ?? {}
    // P05: con `engine.runner` encendida todo encargo nuevo es del Runner: sin desvíos a Legacy ni decisiones por expresión regular.
    if (await flags.isOn('engine.runner', requireUserId())) return createDefault(req, res)
    const withoutAttachments = body.attachments === undefined || Array.isArray(body.attachments) && !body.attachments.length
    if (!config.scriptedMode && config.project && typeof body.goal === 'string' && body.goal.length <= 2000 &&
        !['browserUrl', 'project', 'projectId', 'recipe', 'design', 'execution', 'model'].some(field => Object.hasOwn(body, field)) &&
        (slideRequest(body.goal) || wantsVideo(body.goal) || wantsEventPoster(body.goal) || publicComparison(body.goal))) {
      const { goal, attachments } = createInput.parse(body)
      if (!attachments.length || typeof attachments[0] !== 'string') {
        req.body = { goal, ...(attachments.length ? { attachments } : {}) }
        return next()
      }
    }
    if (projectWorkspace.available && typeof body.goal === 'string' && body.goal.length <= 2000 &&
        !['browserUrl', 'project', 'projectId', 'recipe', 'design'].some(field => Object.hasOwn(body, field)) &&
        withoutAttachments && wantsInteractiveProject(body.goal)) {
      const parsed = createInput.parse(body)
      req.body = { goal: parsed.goal, project: 'web' }
      return next()
    }
    if (browser.full && withoutAttachments && typeof body.goal === 'string' && body.goal.length <= 20_000 &&
        !['browserUrl', 'project', 'projectId', 'recipe', 'design'].some(field => Object.hasOwn(body, field))) {
      const target = loginBrowserTarget(body.goal) ?? browserTarget(body.goal)
      if (target) req.body = body = { ...body, browserUrl: target }
    }
    const hasFiles = Array.isArray(body.attachments) && body.attachments.some((file: unknown) => typeof file !== 'string')
    const browserMission = browser.full && Object.hasOwn(body, 'browserUrl')
    if (['recipe', 'design'].some(field => Object.hasOwn(body, field)) ||
        body.execution?.provider === 'claude' && !config.env.NEXO_CLAUDE_OWNER_UID || body.model === 'claude' || !browserMission && Object.hasOwn(body, 'browserUrl') ||
        !browserMission && !hasFiles && (Object.hasOwn(body, 'model') || Object.hasOwn(body, 'project'))) return next()
    const uid = requireUserId()
    const { quality: selected, execution, attachments: sources, project: _project, model: _model, ...input } = createInput.parse(body)
    const files = sources.length > 0 && typeof sources[0] !== 'string' ? missionInputs.parse(sources) : undefined
    const saved = await settings.read()
    const provider = execution ? execution.provider === 'gemini' ? 'gemini' : 'claude-personal'
      : !input.browserUrl && uid === config.env.NEXO_CLAUDE_OWNER_UID && !config.scriptedRemote && saved.provider === 'claude'
        ? 'claude-personal' : 'gemini'
    if (provider === 'claude-personal' && uid === config.env.NEXO_CLAUDE_OWNER_UID) await requireOwner(req, res)
    const vertexQuality = saved.vertexModel === 'claude-haiku-5-5' ? 'rapida' :
      saved.vertexModel === 'claude-sonnet-5-5' ? 'equilibrada' : 'maxima'
    const startedAt = Date.now()
    const creating = createRunnerMission(uid, key.parse(req.get('Idempotency-Key')), {
      ...input, execution: { provider }, attachments: files ? [] : z.array(z.string()).parse(sources), ...(files ? { files } : {}),
      quality: selected ?? (provider === 'gemini' && saved.vertexModel ? vertexQuality : saved.quality) ??
        (provider === 'gemini' ? vertexQuality : 'equilibrada'),
    })
    // P14: en sombra, el enrutador decide a la vez y solo lo registra; la misión nueva se crea igual.
    const shadow = input.browserUrl || input.projectId ? undefined : router.shadowOnCreate(uid, input.goal, startedAt, creating)
    const mission = await creating
    // Prueba en dev19 (9-dic): la sombra solo registra; la respuesta no la espera (antes sumaba hasta 3,5 s al «Pidiendo…»).
    void shadow
    res.status(202).location('/v1/missions/' + mission.id).json(runnerSummary(mission))
  })
  /** P05 · Runner por defecto. Nexo elige el modelo (sin `model` ni suscripción personal) y el navegador se abre a mitad de misión. */
  const defaultInput = z.strictObject({
    goal: z.string().trim().min(1).max(20_000), attachments: z.union([attachments, missionInputs]).default([]),
    quality: quality.optional(), projectId: segment.optional(), browserUrl: browserUrl.optional(), contextFrom: segment.optional(),
  }).refine(value => !value.browserUrl || !value.attachments.length && !value.projectId, 'Un encargo de navegador no admite adjuntos ni proyecto.')
  async function createDefault(req: express.Request, res: express.Response) {
    const uid = requireUserId()
    const legacyOnly = ['recipe', 'design', 'model', 'execution', 'project'].filter(field => Object.hasOwn(req.body ?? {}, field))
    if (legacyOnly.length) throw new Problem(400, 'Nexo elige cómo hacer cada encargo: cuéntalo en el mensaje (' + legacyOnly.join(', ') + ' ya no se admite).')
    const { quality: selected, attachments: sources, ...input } = defaultInput.parse(req.body)
    if (input.browserUrl && !browser.full) throw new Problem(503, 'Navegador no disponible.')
    const files = sources.length > 0 && typeof sources[0] !== 'string' ? missionInputs.parse(sources) : undefined
    const saved = await settings.read()
    const startedAt = Date.now()
    const creating = createRunnerMission(uid, key.parse(req.get('Idempotency-Key')), {
      ...input, execution: { provider: 'gemini' }, attachments: files ? [] : z.array(z.string()).parse(sources), ...(files ? { files } : {}),
      quality: selected ?? saved.quality ?? 'equilibrada',
    }, { byRule: false })
    const shadow = input.browserUrl || input.projectId ? undefined : router.shadowOnCreate(uid, input.goal, startedAt, creating)
    const mission = await creating
    // Prueba en dev19 (9-dic): la sombra solo registra; la respuesta no la espera (antes sumaba hasta 3,5 s al «Pidiendo…»).
    void shadow
    console.log(JSON.stringify({ event: 'engine.default', missionId: mission.id, browser: !!input.browserUrl, files: !!files?.length }))
    res.status(202).location('/v1/missions/' + mission.id).json(runnerSummary(mission))
  }
  /** P05 · «Continuar como misión nueva»: una misión del Runner con el traspaso escrito de la misión Legacy. */
  app.post('/v1/missions/:id/continue', async (req, res) => {
    const uid = requireUserId(), missionId = id.parse(req.params.id)
    if (!await flags.isOn('engine.runner', uid)) throw new Problem(404, 'No disponible.')
    if (await runner.read(uid, missionId)) throw new Problem(409, 'Esta misión ya es del motor actual: escríbele directamente.')
    const old = await store.read(missionId)
    if (!old || old.userId !== uid) throw new Problem(404, 'Misión inexistente.')
    const saved = await settings.read()
    const mission = await createRunnerMission(uid, continueKey(old), { goal: legacyHandover(old), attachments: [],
      execution: { provider: 'gemini' }, quality: saved.quality ?? 'equilibrada' }, { byRule: false })
    console.log(JSON.stringify({ event: 'legacy.continued', from: old.id, missionId: mission.id }))
    res.status(202).location('/v1/missions/' + mission.id).json(runnerSummary(mission))
  })
  app.get('/v1/missions', async (req, res) => {
    const state = z.enum(['queued', 'running', 'waiting_user', 'paused', 'completed', 'failed', 'cancelled']).optional().parse(req.query.state)
    const uid = requireUserId()
    const cursor = z.coerce.number().int().positive().optional().parse(req.query.cursor)
    const items = await runner.store.list<F1Mission>(runner.store.missions(uid), [
      ...(state ? [{ field: 'state', op: '==' as const, value: state }] : []),
      ...(cursor ? [{ field: 'updatedAt', op: '<=' as const, value: cursor - 1 }] : []),
    ], { field: 'updatedAt', direction: 'desc', limit: 31 })
    const old = cursor ? [] : (await store.list()).filter(m => !state || m.state === state || m.state === 'waiting' && state === 'waiting_user')
    res.json({
      // P17: las ejecuciones de una rutina con estado no son misiones de la lista; se ven en la historia de la rutina.
      missions: [...items.slice(0, 30).filter(listed).map(runnerSummary), ...old.map(summary)],
      nextCursor: items.length > 30 ? items[29].updatedAt : null,
    })
  })
  app.get('/v1/missions/:id', async (req, res) => {
    const missionId = id.parse(req.params.id), uid = requireUserId()
    const mission = await runner.read(uid, missionId)
    if (!mission) {
      const old = await store.read(missionId)
      if (!old) throw new Problem(404, 'Misión inexistente.')
      // P05: con el Runner por defecto, Legacy se ve en solo lectura y se sigue como misión nueva.
      res.json({ ...summary(old), ...(await legacyReadOnly({ runner, flags }) ? { readOnly: true, continueAsNew: true } : {}) }); return
    }
    const path = runner.store.mission(uid, missionId)
    const cutoff = z.coerce.number().int().nonnegative().optional().parse(req.query.since)
    const [events, artifacts, milestones] = await Promise.all([runner.store.events(uid, missionId),
      runner.store.list<Artifact>(path + '/artifacts'), runner.store.milestones(uid, missionId, mission.lastSeenSeq)])
    const since = buildSince(mission.id, milestones.map(({ seq: _seq, ...item }) => item), cutoff ?? -1)
    if (since) {
      since.fromAt = Math.max(mission.lastSeenAt ?? mission.createdAt, cutoff ?? 0)
      since.throughSeq = milestones.reduce((latest, item) => Math.max(latest, item.seq), 0)
    }
    res.json({ ...runnerPublicMission(mission), events, artifacts, ...(since ? { since } : {}) })
  })
  // P27: Ver progreso › Equipo. Lo único de la interfaz que nombra modelos: una fila por hilo y el coste por modelo.
  app.get('/v1/missions/:id/team', async (req, res) => {
    const missionId = id.parse(req.params.id), uid = requireUserId()
    if (!await flags.isOn('team.ui', uid)) throw new Problem(404, 'No disponible.')
    const mission = await runner.read(uid, missionId)
    if (!mission) throw new Problem(404, 'Misión inexistente.')
    const state = mission.state === 'completed' ? 'done' as const : mission.state === 'failed' || mission.state === 'cancelled' ? 'failed' as const
      : mission.state === 'queued' ? 'pending' as const : 'running' as const
    res.set('Cache-Control', 'private, no-store').json(teamView(mission.goal, mission.team, { receipts: mission.receipts,
      quality: await teamQualityFor(uid), available: await modelAvailability.available().catch(() => undefined),
      missionModel: mission.model, missionState: state }))
  })
  app.post('/v1/missions/:id/seen', async (req, res) => {
    const { throughSeq } = z.strictObject({ throughSeq: z.number().int().positive() }).parse(req.body)
    res.json(await runner.markSeen(requireUserId(), id.parse(req.params.id), throughSeq))
  })
  app.delete('/v1/missions/:id', async (req, res, next) => {
    const missionId = id.parse(req.params.id)
    if (!await runner.erase(requireUserId(), missionId)) return next()
    if (config.memoryMode) await runner.purge(purgeObjects, missionId)
    res.json({ deleted: true })
  })
  app.get('/v1/missions/:id/events', async (req, res, next) => {
    const missionId = id.parse(req.params.id), uid = requireUserId()
    if (!await runner.read(uid, missionId)) {
      if (req.query.after === undefined && req.accepts('text/event-stream')) { next(); return }
      const old = await store.read(missionId)
      if (!old) throw new Problem(404, 'Misión inexistente.')
      const after = z.coerce.number().int().nonnegative().default(0).parse(req.query.after)
      res.json(old.events.filter(event => event.id > after).slice(0, 200)); return
    }
    const after = z.coerce.number().int().nonnegative().optional().parse(req.query.after)
    res.json(await runner.store.events(uid, missionId, after))
  })
  app.get('/v1/missions/:id/artifacts/:aid', async (req, res) => {
    const uid = requireUserId(), missionId = id.parse(req.params.id)
    if (!await runner.read(uid, missionId)) throw new Problem(404, 'Entregable inexistente.')
    const path = runner.store.mission(uid, missionId)
    const artifact = await runner.store.get<Artifact>(path + '/artifacts/' + segment.parse(req.params.aid))
    if (!artifact) throw new Problem(404, 'Entregable inexistente.')
    res.json(artifact)
  })
  app.post(['/v1/missions/:id/messages', '/v1/missions/:id/chat'], async (req, res, next) => {
    const uid = requireUserId(), missionId = id.parse(req.params.id)
    if (!await runner.read(uid, missionId)) return next()
    const { text, attachments: sources } = z.object({ text: z.string().trim().max(20_000),
      attachments: z.union([attachments, missionInputs]).default([]) }).strict()
      .refine(value => value.text || value.attachments.length).parse(req.body)
    const files = sources.length && typeof sources[0] !== 'string' ? missionInputs.parse(sources) : undefined
    const messageKey = key.optional().parse(req.get('Idempotency-Key'))
    res.status(202).json(await runner.message(uid, missionId, {
      text: text || 'Adjunto el documento.', attachments: files ? [] : attachments.parse(sources), ...(files ? { files } : {}),
    }, messageKey))
  })
  // P15 · «Es otra cosa»: el mensaje que el enrutador llevó a esta misión pasa a una misión nueva. Si el Runner aún no lo
  // había leído, la original queda como estaba (`retracted: true`); si ya lo leyó, se crea la nueva igualmente.
  app.post('/v1/missions/:id/messages/:messageId/elsewhere', async (req, res) => {
    const uid = requireUserId(), missionId = id.parse(req.params.id), messageId = segment.parse(req.params.messageId)
    z.strictObject({}).parse(req.body ?? {})
    if ((await router.modes(uid)).live === 'off') throw new Problem(404, 'No disponible.')
    const original = await runner.read(uid, missionId)
    const message = original && await runner.store.get<MissionMessage>(runner.store.mission(uid, missionId) + '/messages/' + messageId)
    if (!original || !message || message.role !== 'user') throw new Problem(404, 'Mensaje inexistente.')
    if (message.attachments.length) throw new Problem(409, 'Este mensaje lleva adjuntos: escríbelo de nuevo en Inicio.')
    const requestKey = key.parse(req.get('Idempotency-Key'))
    const existing = message.movedTo && await runner.read(uid, message.movedTo)
    const created = existing || await createRunnerMission(uid, requestKey, { goal: message.text, attachments: [],
      quality: original.requestedQuality ?? original.quality, execution: original.execution })
    const { retracted } = await runner.moveMessage(uid, missionId, messageId, created.id)
    res.status(201).location('/v1/missions/' + created.id).json({ retracted, mission: runnerSummary(created) })
  })
  app.post('/v1/missions/:id/steps/:stepId/:action', async (req, res) => {
    const uid = requireUserId(), missionId = id.parse(req.params.id), stepId = segment.parse(req.params.stepId)
    const action = z.enum(['skip', 'stop']).parse(req.params.action)
    z.strictObject({}).parse(req.body ?? {})
    const text = (action === 'skip' ? 'Salta' : 'Para') + ' el paso «' + stepId + '» y no vuelvas a ejecutarlo.'
    res.status(202).json(await runner.message(uid, missionId, { text, attachments: [] },
      key.optional().parse(req.get('Idempotency-Key')), { id: stepId, action }))
  })
  app.post(['/v1/missions/:id/control', '/v1/missions/:id/cancel', '/v1/missions/:id/retry'], async (req, res, next) => {
    const uid = requireUserId(), missionId = id.parse(req.params.id)
    const alias = req.path.replace(/\/$/, '').split('/').at(-1)?.toLowerCase()
    if (alias !== 'control' && !await runner.read(uid, missionId)) { next(); return }
    const selected = alias === 'control' ? z.object({ action }).strict().parse(req.body).action : action.parse(alias)
    res.json(runnerSummary(await runner.control(uid, missionId, selected)))
  })
  app.get('/v1/attention', async (req, res) => {
    z.literal('open').optional().parse(req.query.state)
    res.json(await runner.attention(requireUserId()))
  })
  app.get('/v1/inbox', async (_req, res) => {
    res.set('Cache-Control', 'private, no-store').json({ cards: await runner.inbox(requireUserId()) })
  })
  app.post('/v1/attention/:id/resolve', async (req, res) => {
    const input = z.object({ choice: segment, edit: z.string().max(12_000).optional(), remember: z.boolean().optional() }).strict().parse(req.body)
    const idempotencyKey = key.optional().parse(req.get('Idempotency-Key'))
    res.json(await runner.resolve(requireUserId(), segment.parse(req.params.id), { ...input, idempotencyKey }))
  })
  app.get('/v1/me/policies', async (_req, res) => { res.json(await runner.store.policies(requireUserId())) })
  // P13: candidatas del enrutador (lo usará /v1/route en P14). Sin embeddings en la respuesta: solo si los hay.
  app.get('/v1/route/candidates', async (_req, res) => {
    const uid = requireUserId()
    const rows = await runner.candidates(uid, routineCandidates(uid, await automations.list()))
    res.set('Cache-Control', 'private, no-store').json({ candidates: rows.map(({ embedding, ...row }) => ({ ...row, hasEmbedding: !!embedding })) })
  })

  app.get('/v1/stream', async (req, res) => {
    const uid = requireUserId()
    const cursor = /^([a-f0-9]{64}):(\d+)$/.exec(req.get('Last-Event-ID') ?? '')
    let routinesActive = (await automations.list()).filter(item => item.active).length
    res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no', 'Cache-Control': 'private, no-store' }).flushHeaders()
    const watches = new Map<string, () => void>()
    const snapshots = new Map<string, string>()
    const send = (event: { type: string }, checkpoint?: string) => {
      const name = event.type === 'attention.reminded' || event.type === 'usage.warning' ? 'message' : event.type
      if (!res.destroyed && !res.write((checkpoint ? 'id: ' + checkpoint + '\n' : '') + 'event: ' + name +
        '\ndata: ' + JSON.stringify(event) + '\n\n')) res.end()
    }
    // Que el cierre quede en el registro: antes el canal se cortaba sin rastro y el cliente reconectaba cada 3 s.
    const stop = () => { if (!res.writableEnded) console.error(JSON.stringify({ event: 'stream.closed_on_error' })); res.end() }
    let counters = ''
    let current: F1Mission[] = []
    const sendCounters = () => {
      const event: UserStreamEvent = { type: 'counters', routinesActive,
        attentionOpen: current.reduce((sum, mission) => sum + runnerSummary(mission).attentionCount, 0),
        running: current.filter(mission => mission.state === 'running' || mission.state === 'queued').length }
      const serialized = JSON.stringify(event)
      if (serialized !== counters) { counters = serialized; send(event) }
    }
    const unsubscribe = runner.store.watchMissions(uid, missions => {
      current = missions
      const remaining = new Set(watches.keys())
      for (const mission of missions) {
        remaining.delete(mission.id)
        if (!listed(mission)) continue
        const item = runnerSummary(mission), serialized = JSON.stringify(item)
        if (snapshots.get(mission.id) !== serialized) {
          snapshots.set(mission.id, serialized)
          send({ type: 'mission.summary', mission: item } as UserStreamEvent)
        }
        if (!watches.has(mission.id)) watches.set(mission.id,
          runner.store.watchEvents(uid, mission.id, cursor?.[1] === mission.id ? Number(cursor[2]) : 0, events => {
            for (const event of events) send(event, mission.id + ':' + event.seq)
          }, stop))
      }
      for (const removed of remaining) { watches.get(removed)?.(); watches.delete(removed); snapshots.delete(removed) }
      sendCounters()
    }, stop)
    const heartbeat = setInterval(() => { if (!res.destroyed && !res.write(': keepalive\n\n')) stop() }, 15_000)
    const stopRoutines = automations.watch(uid, count => { routinesActive = count; sendCounters() }, run => {
      const event: UserStreamEvent = { type: 'routine.fired', routineId: run.ruleId,
        state: run.state === 'failed' ? 'failed' : 'started', ...(run.missionId ? { missionId: run.missionId } : {}) }
      send(event)
      if (run.state === 'fired' && run.newResult && run.notice && !run.delivery) {
        const metric = run.metric
        const change = metric?.changePercent ?? 0
        const delta = metric && change !== 0
          ? (change > 0 ? '↑ ' : '↓ ') + Math.abs(change).toLocaleString('es-ES', { maximumFractionDigits: 1 }) + ' %'
          : undefined
        const item = { kind: 'flash', routineId: run.ruleId, text: metric?.value ?? run.notice, badge: metric?.badge ?? 'OK',
          tone: change > 0 ? 'up' : change < 0 ? 'down' : 'neutral', ...(delta ? { delta } : {}) } as const
        void notifications.allowsRoutineResult(uid).then(allowed => {
          const flash: UserStreamEvent = { type: 'edge.flash', id: run.id, expiresAt: Date.now() + 5000, item }
          if (!allowed) send(flash)
        }).catch(stop)
      }
    }, () => {
      // Prueba en dev19 (9-dic): sin índice, esta consulta fallaba y cerraba el canal entero cada 3 s; la misión no recibía
      // nada (ni la ficha por aprobar). Las rutinas son secundarias: se registra y el canal sigue con las misiones.
      console.error(JSON.stringify({ event: 'stream.routines_failed' }))
    })
    res.on('close', () => {
      clearInterval(heartbeat)
      unsubscribe()
      stopRoutines?.()
      for (const unwatch of watches.values()) unwatch()
    })
  })

  if (config.memoryMode || config.env.NEXO_ENTRYPOINT === 'callbacks') {
    const launchInput = z.object({ userId: z.string().refine(isRunnerUserId), missionId: id, seq: z.number().int().positive() }).strict()
    const envelope = z.object({ launch: launchInput, payload: z.unknown().optional() }).strict()
    const token = (header: string | undefined) => z.string().regex(/^[a-f0-9]{64}$/).parse(header)
    const delivery = runnerDelivery(config)
    app.post('/internal/runner/project', express.json({ limit: '4kb' }), async (req, res) => {
      const launch = launchInput.parse(req.body)
      const mission = await runner.read(launch.userId, launch.missionId)
      runner.authorize(mission, launch.seq, token(req.get('X-Nexo-Runner-Token')))
      if (!delivery) {
        if (mission!.projectId) throw new Problem(503, 'La entrega de proyectos no está configurada.')
        res.json(null); return
      }
      res.json(await deliveryResult(delivery.checkout(launch, mission!.projectId)))
    })
    app.post('/internal/runner/delivery', express.json({ limit: '4kb' }), async (req, res) => {
      const { launch, payload } = envelope.parse(req.body)
      const artifact = z.string().regex(/^[\w-]{1,128}$/).parse(payload)
      runner.authorize(await runner.read(launch.userId, launch.missionId), launch.seq, token(req.get('X-Nexo-Runner-Token')))
      if (!delivery) throw new Problem(503, 'La entrega no está configurada.')
      res.json(await deliveryResult(delivery.previous(launch, artifact)))
    })
    app.post('/internal/runner/start', express.json({ limit: '4kb' }), async (req, res) => {
      const { wakeAt, ...launch } = launchInput.extend({ wakeAt: z.number().int().positive().optional() }).parse(req.body)
      if (wakeAt === undefined) await runner.start(launch)
      else await runner.wake(launch, wakeAt)
      res.status(204).end()
    })
    app.post('/internal/runner/heartbeat-sweep', async (_req, res) => {
      await runner.purge(purgeObjects)
      await runner.sweep()
      res.status(204).end()
    })
    app.post('/internal/runner/state', express.json({ limit: '4kb' }), async (req, res) => {
      const launch = launchInput.parse(req.body)
      const snapshot = await runner.runnerSnapshot(launch, token(req.get('X-Nexo-Runner-Token')))
      // P06: política del broker para esta misión. Con la bandera apagada el broker se comporta como antes.
      res.json({ ...snapshot, broker: await brokerPolicy(flags, modelAvailability, launch.userId),
        // P08: modo del verificador y modelos que responden aquí (para `verifierFor` y la segunda opinión).
        verify: { mode: await flags.mode('verify.block', launch.userId), available: await modelAvailability.available() },
        // P11: matriz de restricciones y datos estructurados.
        extract: { mode: await flags.mode('extract.matrix', launch.userId) },
        // P10: regla de fechas y supuestos.
        dates: { mode: await flags.mode('dates.rule', launch.userId) },
        email: { mode: selfEmail ? await flags.mode('email.self', launch.userId) : 'off' },
        // P19: herramienta `pagespeed` (el broker vuelve a comprobarlo antes de medir).
        measure: { mode: await flags.mode('measure.pagespeed', launch.userId) },
        // P20: GitHub de solo lectura.
        github: { mode: await flags.mode('github.read', launch.userId) },
        // P05: Runner por defecto: fecha, hora y zona en cada turno y navegador disponible sin URL inicial.
        engine: { mode: await flags.mode('engine.runner', launch.userId), browser: !!browser.full },
        // P21: apps con datos en el navegador y verificación que usa la app.
        apps: { mode: await flags.mode('apps.publish', launch.userId), data: await flags.mode('apps.data', launch.userId) },
        design: { mode: await flags.mode('design.rubric', launch.userId) },
        // P25: un hilo por papel. Solo actúa con `broker.multi` encendida (si no, el broker usa el modelo de la misión).
        team: { mode: await flags.mode('team.live', launch.userId), ...await userOverrides(roles, flags, launch.userId),
          // P27: Ajustes › Calidad (techo o suelo de `pickModel`), solo con `team.ui`.
          ...await asUser({ uid: launch.userId, email: '' }, async () => { const quality = await teamQualityFor(launch.userId); return quality ? { quality } : {} }) },
        // P17: ejecución de rutina con estado (encendida): esfuerzo de `pickModel` y herramienta `routine_record`.
        ...(snapshot.routine ? { routine: await routineSnapshot(launch.userId, snapshot.routine) } : {}) })
    })
    // P17: criterios congelados de la revisión vigente (solo cuando la ejecución no vuelve a planificar).
    async function routineSnapshot(uid: string, routine: { id: string; revision: number; first: boolean; effort?: string }) {
      const { id, revision, ...visible } = routine
      const state = routineStates && !routine.first ? await routineStates.read(uid, id).catch(() => undefined) : undefined
      return { ...visible, ...(state?.criteria?.revision === revision ? { criteria: state.criteria.list } : {}) }
    }
    app.post('/internal/runner/inputs', express.json({ limit: '4kb' }), async (req, res) => {
      res.json(await runner.runnerInputs(launchInput.parse(req.body), token(req.get('X-Nexo-Runner-Token'))))
    })
    app.post('/internal/runner/connector', express.json({ limit: '24kb' }), async (req, res) => {
      const { launch, payload } = envelope.parse(req.body)
      const request = z.object({ tool: z.string().min(1).max(128).optional(), input: z.record(z.string(), z.unknown()).optional() }).strict().parse(payload)
      res.json(await runnerConnector(launch, token(req.get('X-Nexo-Runner-Token')), request))
    })
    app.post('/internal/runner/routine', express.json({ limit: '4kb' }), async (req, res) => {
      const { launch, payload } = envelope.parse(req.body)
      // P18: el agente no concede permisos: la rutina nace sin conexiones concedidas y la persona las añade al editarla.
      const { id, input: { grants: _grants, ...input } } = z.strictObject({ id: segment, input: routineInput }).parse(payload)
      const mission = await runner.read(launch.userId, launch.missionId)
      runner.authorize(mission, launch.seq, token(req.get('X-Nexo-Runner-Token')))
      if (mission!.origin === 'routine' || !['cron', 'interval', 'watch'].includes(input.trigger.kind))
        throw new Problem(403, 'Esta misión no puede crear esa rutina.')
      const hash = createHash('sha256').update(JSON.stringify([launch.userId, launch.missionId, id])).digest('hex')
      const routineId = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
      const rule = await asUser({ uid: launch.userId, email: mission!.notificationEmail ?? '' },
        () => automations.saveRoutine(input, routineId, 'idempotent'))
      res.json({ routineId: rule.id, title: rule.title })
    })
    // P16 · Email al propio usuario. El destinatario sale de la misión (fijado al crearla), nunca de la petición.
    // P20: lectura de un repo de GitHub para el agente (también en rutinas desatendidas: es solo lectura).
    app.post('/internal/runner/github', express.json({ limit: '8kb' }), async (req, res) => {
      const { launch, payload } = envelope.parse(req.body)
      const { repo } = z.strictObject({ repo: z.string().trim().min(3).max(300) }).parse(payload)
      runner.authorize(await runner.read(launch.userId, launch.missionId), launch.seq, token(req.get('X-Nexo-Runner-Token')))
      if (await flags.mode('github.read', launch.userId) !== 'on') { res.json({ ok: false, repo, problem: 'github', text: 'GitHub no está disponible.' }); return }
      const result = await github.read(launch.userId, repo)
      console.log(JSON.stringify({ event: 'github.read', missionId: launch.missionId, ok: result.ok, via: result.ok ? result.via : undefined,
        ...(!result.ok ? { reason: 'necesita' in result ? 'acceso' : result.problem } : {}) }))
      res.json(result)
    })
    app.post('/internal/runner/email', express.json({ limit: '64kb' }), async (req, res) => {
      const { launch, payload } = envelope.parse(req.body)
      const { id, subject, body } = z.strictObject({ id: z.string().regex(/^[A-Za-z0-9_-]{1,160}$/),
        subject: z.string().trim().min(1).max(150), body: z.string().trim().min(1).max(20_000) }).parse(payload)
      const mission = await runner.read(launch.userId, launch.missionId)
      runner.authorize(mission, launch.seq, token(req.get('X-Nexo-Runner-Token')))
      const mode = await flags.mode('email.self', launch.userId)
      if (mode === 'off' || !selfEmail) { res.json({ sent: false, text: 'El email propio no está disponible.' }); return }
      // P17: rutina borrada mientras corría ⇒ ningún email más.
      const routine = mission!.routineState
      if (routine && routineStates && !await routineStates.read(launch.userId, routine.id)) {
        res.json({ sent: false, text: 'La rutina se ha borrado: no se envía nada.' }); return
      }
      const result = await selfEmail.send(mission!, id, { subject, body }, mode)
      if (routine && routineStates && result.sent) await routineStates.markEmailed(launch.userId, routine.id).catch(() => undefined)
      res.json(result)
    })
    // P17: lo que deja una ejecución en el estado de su rutina (plan la primera vez, mediciones, informe).
    app.post('/internal/runner/routine-state', express.json({ limit: '32kb' }), async (req, res) => {
      const { launch, payload } = envelope.parse(req.body)
      const input = routineRecordInput.or(routineCriteriaInput).parse(payload)
      const mission = await runner.read(launch.userId, launch.missionId)
      runner.authorize(mission, launch.seq, token(req.get('X-Nexo-Runner-Token')))
      const routine = mission!.routineState
      if (!routine || routine.mode !== 'on' || !routineStates) { res.json({ recorded: false, text: 'Esta misión no es una ejecución de rutina.' }); return }
      if ('criteria' in input) { res.json({ recorded: await routineStates.freezeCriteria(launch.userId, routine.id, routine.revision, input.criteria) }); return }
      const result = await routineStates.record(launch.userId, routine.id, mission!.id, routine.revision, input)
      if (!result) { res.json({ recorded: false, text: 'La rutina ya no existe.' }); return }
      res.json({ recorded: true, planFrozen: result.planFrozen, planKept: result.planKept, comparisons: result.comparisons })
    })
    app.post('/internal/runner/browser', express.json({ limit: '8kb' }), async (req, res) => {
      const { launch, payload } = envelope.parse(req.body)
      const request = z.object({ revision: z.number().int().positive().optional(), action: fullAgentAction.optional() }).strict().parse(payload)
      res.json(await runnerBrowser(launch, token(req.get('X-Nexo-Runner-Token')), request))
    })
    // P09: lectura con JavaScript. Apagada no abre nada; en sombra lee y registra sin dárselo al agente; encendida lo devuelve.
    app.post('/internal/runner/read', express.json({ limit: '8kb' }), async (req, res) => {
      const { launch, payload } = envelope.parse(req.body)
      const { url } = z.strictObject({ url: z.url().max(4096) }).parse(payload)
      runner.authorize(await runner.read(launch.userId, launch.missionId), launch.seq, token(req.get('X-Nexo-Runner-Token')))
      res.json(await runnerRead(flags, browser, launch.userId, url))
    })
    app.post('/internal/runner/artifact-tool', express.json({ limit: '256kb' }), async (req, res) => {
      const { launch, payload } = envelope.parse(req.body)
      const { name, input } = z.strictObject({ name: z.enum(['pdf_build', 'pdf_patch', 'doc_propose', 'sheet_apply', 'canvas_patch']),
        input: z.record(z.string(), z.unknown()) }).parse(payload)
      const secret = token(req.get('X-Nexo-Runner-Token'))
      const result = await runner.store.withWriter(launch.userId, launch.missionId, mission => {
        runner.authorize(mission, launch.seq, secret)
        if (name === 'pdf_build' && input.missionId !== undefined && input.missionId !== launch.missionId)
          throw new Problem(403, 'El entregable no pertenece a esta misión.')
        return asUser({ uid: launch.userId, email: '' }, async () => {
          const artifactId = z.string().regex(/^[\w-]{1,128}$/)
          if (name === 'sheet_apply') return sheetApply(artifacts, z.strictObject({
            artifactId, version: versionInput, summary: z.string().min(1).max(500), ops: sheetOps,
          }).parse(input))
          if (name === 'canvas_patch') return canvasPatchApply(artifacts, canvasPatch.extend({ artifactId, version: versionInput }).parse(input))
          return executeArtifactTool(artifacts, name, name === 'pdf_build' ? { ...input, missionId: launch.missionId } : input)
        })
      })
      if (result === undefined) throw new Problem(404, 'Misión inexistente.')
      res.json(result)
    })
    app.post('/internal/runner/signals', express.json({ limit: '4kb' }), async (req, res) => {
      const { userId, missionId, seq } = launchInput.parse(req.body)
      const secret = token(req.get('X-Nexo-Runner-Token'))
      const initial = await runner.read(userId, missionId)
      runner.authorize(initial, seq, secret)
      res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }).flushHeaders()
      const close = () => res.end()
      const send = (event: string, data: unknown) => {
        if (!res.destroyed && !res.writableEnded && !res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n')) close()
      }
      const mission = runner.store.watchMission(userId, missionId, current => {
        if (!current || current.launchSeq !== seq || current.jobToken !== secret) { close(); return }
        send('mission', { state: current.state, control: current.control, controlId: current.controlId })
        if (current.state !== 'queued' && current.state !== 'running') close()
      }, close)
      const messages = runner.store.watchMessages(userId, missionId, entries => send('messages', entries), close)
      const heartbeat = setInterval(() => {
        if (!res.destroyed && !res.writableEnded && !res.write(': keepalive\n\n')) close()
      }, 15_000)
      res.on('close', () => { clearInterval(heartbeat); mission(); messages() })
    })
    app.post('/internal/runner/checkpoint', express.json({ limit: '256kb' }), async (req, res) => {
      const { launch, payload } = envelope.parse(req.body)
      res.json(await runner.checkpoint(launch, token(req.get('X-Nexo-Runner-Token')), checkpointInput.parse(payload)))
    })
    app.post('/internal/runner/budget', express.json({ limit: '4kb' }), async (req, res) => {
      res.json({ continue: await runner.checkBudget(launchInput.parse(req.body), token(req.get('X-Nexo-Runner-Token'))) })
    })
    app.post('/internal/runner/turn', express.json({ limit: '4kb' }), async (req, res) => {
      const { launch, payload } = envelope.parse(req.body)
      const { turnId, call, ...tokens } = turnInput.parse(payload)
      const billed = await billedModel(flags, modelAvailability, launch.userId, call?.model)
      res.json(await runner.recordTurn(launch, token(req.get('X-Nexo-Runner-Token')), turnId, tokens, call, billed))
    })
    app.post('/internal/runner/effect', express.json({ limit: '256kb' }), async (req, res) => {
      const { launch, payload } = envelope.parse(req.body)
      const { id, result } = z.object({ id: segment, result: z.object({ text: z.string().max(200_000), error: z.boolean().optional() }).optional() }).strict().parse(payload)
      res.json(await runner.effect(launch, token(req.get('X-Nexo-Runner-Token')), id, result))
    })
    app.post('/internal/runner/object', express.raw({ type: 'application/gzip', limit: maxRunnerObject }), async (req, res) => {
      if (!objects) throw new Problem(503, 'El almacenamiento de la misión no está configurado.')
      const launch = launchInput.parse({ userId: req.query.userId, missionId: req.query.missionId, seq: Number(req.query.seq) })
      const kind = z.enum(['sessions', 'artifacts']).parse(req.query.kind)
      const object = z.uuid().parse(req.query.id)
      const upload = Buffer.isBuffer(req.body)
      const secret = token(req.get('X-Nexo-Runner-Token'))
      const path = `users/${launch.userId}/missions/${launch.missionId}/${kind}/${object}.tar.gz`
      if (upload) {
        const stored = await runner.store.withWriter(launch.userId, launch.missionId, async mission => {
          runner.authorize(mission, launch.seq, secret, kind === 'sessions' ? 'checkpoint' : 'none')
          if (req.body.length < 2 || req.body[0] !== 31 || req.body[1] !== 139) throw new Problem(400, 'El objeto debe estar comprimido.')
          if (kind === 'artifacts' && req.query.delivery === '1') {
            if (!delivery) throw new Problem(503, 'La entrega no está configurada.')
            if (mission.state !== 'running') throw new Problem(409, 'Esta ejecución ya no está activa.')
            if (req.query.part !== undefined) {
              await delivery.part(launch, object, z.coerce.number().int().parse(req.query.part), req.body)
              return { partial: true } as const
            }
            const bytes = req.query.parts === undefined ? req.body :
              await delivery.assemble(launch, object, z.coerce.number().int().parse(req.query.parts))
            return { payload: await deliveryResult(delivery.receive(launch, object, bytes, mission.projectId)) }
          }
          if (req.body.length > maxRunnerObject) throw new Problem(413, 'El objeto es demasiado grande.')
          return { payload: { uri: await objects.write(path, req.body) } }
        })
        if (!stored) throw new Problem(403, 'Identidad del agente no autorizada.')
        if (stored.partial) res.status(204).end()
        else res.json(stored.payload)
      } else {
        const mission = await runner.read(launch.userId, launch.missionId)
        runner.authorize(mission, launch.seq, secret)
        if (kind !== 'sessions' || !mission?.sessionRef?.endsWith(':' + object)) throw new Problem(404, 'Objeto inexistente.')
        res.type('application/gzip').send(await objects.read(path))
      }
    })
  }
}
