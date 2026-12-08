import type { Express } from 'express'
import { z } from 'zod'
import type { MatchDecision } from '../../../packages/contracts/src/router.ts'
import { route, RouteCache, routerMatchEvent, profileWithModel, routeTargets, PROFILE_MODEL, type RouteDeps, type RouteResult } from '../route.ts'
import { routineCandidates } from './runner.ts'
import type { ApiContext } from '../services.ts'
import { requireUserId } from '../user-context.ts'

const routeBody = z.object({ text: z.string().trim().min(1).max(20_000) }).strict()

/**
 * P14 · Enrutador. `decide` calcula la decisión con las candidatas de P13; `shadowOnCreate` la registra en sombra al
 * crear una misión desde Inicio, en paralelo con la creación y sin cambiar nada.
 */
export function createRouter({ runner, automations, flags, modelGate, embeddings, scriptedMode }: Pick<ApiContext, 'runner' | 'automations' | 'flags' | 'modelGate' | 'embeddings' | 'scriptedMode'>,
  options: { deadlineMs?: number; now?: () => number } = {}) {
  const now = options.now ?? Date.now
  const deps: RouteDeps = {
    ...(scriptedMode ? {} : { profile: async (text, signal) => {
      if (!await modelGate.usable(PROFILE_MODEL)) throw new Error('sin modelo de perfil')
      return profileWithModel(modelGate, text, signal)
    } }),
    embed: text => embeddings.embed(text, 'RETRIEVAL_QUERY'),
    ...(options.deadlineMs ? { deadlineMs: options.deadlineMs } : {}),
  }
  async function decide(uid: string, text: string, createdAfter?: number): Promise<RouteResult> {
    if (!runner) return route(text, [], now())
    const rows = await runner.candidates(uid, routineCandidates(uid, await automations.list()), { backfill: 0 })
    // En sombra la misión nueva se crea a la vez: no puede ser su propia candidata.
    const usable = createdAfter === undefined ? rows : rows.filter(row => row.kind === 'routine' || row.lastUserTurnAt < createdAfter)
    const result = await route(text, usable, now(), deps)
    return { ...result, targets: routeTargets(result.decision, usable) }
  }
  async function modes(uid: string) {
    const [shadow, live] = await Promise.all([flags.mode('router.shadow', uid), flags.mode('router.live', uid)])
    return { shadow, live }
  }
  return {
    decide, modes,
    /** Sombra al crear: nunca falla la creación ni la retrasa más del plazo del enrutado. */
    async shadowOnCreate(uid: string, text: string, startedAt: number, created: Promise<{ id: string }>) {
      try {
        if ((await modes(uid)).shadow === 'off') return
        const [result, mission] = await Promise.all([decide(uid, text, startedAt), created])
        console.log(JSON.stringify(routerMatchEvent(uid, text, result, 'shadow', { createdMissionId: mission.id, applied: false })))
      } catch (error) {
        console.log(JSON.stringify({ event: 'router.shadow_failed', error: error instanceof Error ? error.constructor.name : typeof error }))
      }
    },
  }
}
export type Router = ReturnType<typeof createRouter>

/** Respuesta pública: la decisión y si el cliente debe aplicarla (solo con `router.live`, P15). */
export function routeResponse(result: RouteResult, live: boolean) {
  const decision: MatchDecision = result.decision
  return { decision, apply: live, outcome: result.outcome, profile: result.profile, targets: result.targets ?? [] }
}

export function registerRoute(app: Express, router: Router) {
  const cache = new RouteCache()
  app.post('/v1/route', async (req, res) => {
    const uid = requireUserId()
    const { text } = routeBody.parse(req.body ?? {})
    const key = z.string().min(8).max(120).optional().parse(req.get('Idempotency-Key') ?? undefined)
    const { shadow, live } = await router.modes(uid)
    const on = live === 'on'
    res.set('Cache-Control', 'private, no-store')
    if (!on && shadow === 'off') { res.json({ decision: { kind: 'new', why: 'The router is off.' }, apply: false, outcome: 'off' }); return }
    const cached = key ? cache.get(uid, key) : undefined
    const result = cached ?? await router.decide(uid, text)
    if (key && !cached) cache.set(uid, key, result)
    if (!cached) console.log(JSON.stringify(routerMatchEvent(uid, text, result, on ? 'live' : 'shadow', { applied: on })))
    res.json(routeResponse(result, on))
  })
}
