import { createServer as httpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as httpsServer } from 'node:https'
import { readFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'
import { isRunnerUserId } from '../claude-worker/runner-user-id.mjs'
import { searchInput, VertexSearch } from './search.ts'
import { fetchPublic } from './tools/web-fetch.ts'
import { googleCredentials, startVertex } from './vertex.ts'
import { chooseModel, effortFor, type BrokerPolicy } from './model-choice.ts'
import { callGemini, geminiInput } from './gemini.ts'
import { ModelLimiter, parseConcurrency } from './reliability.ts'
import { maxRunnerObject, maxModelRequest } from './transfer.ts'
import { measurePageSpeed, pagespeedInput, psiClient, type PsiCall } from './pagespeed.ts'

// Rutas de /internal/runner/* que el broker reenvía a callbacks. Cada `remote.command(...)` del Runner tiene que estar aquí
// (lo comprueba broker.test.ts): P16 (`email`) y P17 (`routine-state`) faltaban y en dev19 habrían dado 404.
export const endpoints = new Set(['state', 'inputs', 'project', 'connector', 'browser', 'signals', 'checkpoint', 'budget', 'turn', 'effect', 'object', 'delivery', 'artifact-tool', 'routine', 'read', 'email', 'routine-state', 'github'])
const modelEndpoints = new Set(['/internal/model', '/internal/runner/review', '/internal/runner/revise'])
const models = z.enum(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'])
const brokerPolicy = z.object({ mode: z.enum(['off', 'shadow', 'on']), allowed: z.array(z.string()) })
/** Cabeceras beta que el broker deja llegar a Vertex (NEXO_VERTEX_BETAS). Vacía por defecto: el SDK manda betas de la API directa. */
export function parseBetas(value: string | undefined) { return new Set((value ?? '').split(',').map(s => s.trim()).filter(s => /^[a-z0-9-]{3,80}$/.test(s))) }
export function forwardedBetas(header: string[] | undefined, allowed: Set<string>) { return [...new Set(header ?? [])].filter(b => allowed.has(b)) }
class BodyTooLarge extends Error {}
const userId = z.string().refine(isRunnerUserId)
const launchInput = z.object({ userId,
  missionId: z.string().regex(/^[\w-]{1,128}$/), seq: z.number().int().positive() }).strict()
const fail = (res: ServerResponse, code: number) => {
  if (res.headersSent) res.destroy()
  else res.writeHead(code, { 'content-type': 'application/json' }).end('{"error":"Servicio interno no disponible."}')
}
export const body = async (req: IncomingMessage, max: number) => {
  const chunks: Buffer[] = []
  let count = 0
  for await (const chunk of req) {
    count += chunk.length
    if (count > max) throw new BodyTooLarge('Exceso de tamaño.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
export async function pipe(response: Response, res: ServerResponse) {
  res.writeHead(response.status, { 'content-type': response.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' })
  if (response.body) await pipeline(Readable.fromWeb(response.body as unknown as Parameters<typeof Readable.fromWeb>[0]), res)
  else res.end()
}

export async function startBroker(options: {
  callbacks: URL; project: string; auth: GoogleAuth; port: number; host: string;
  authenticate?: () => Promise<string>; tls?: { key: Buffer; cert: Buffer };
  claudePersonal?: { ownerUid: string; url: URL; authenticate: () => Promise<string> };
  betas?: Set<string>;
  gemini?: typeof callGemini;
  limiter?: ModelLimiter;
  retries?: number;
  /** P19: cliente de PageSpeed Insights (inyectable en pruebas). */
  pagespeed?: PsiCall;
}) {
  const limiter = options.limiter ?? new ModelLimiter()
  const betasAllowed = options.betas ?? new Set<string>()
  const gemini = options.gemini ?? callGemini
  const { callbacks, project, auth, authenticate } = options
  if (options.claudePersonal && !isRunnerUserId(options.claudePersonal.ownerUid)) throw new Error('UID del propietario no válido.')
  const vertex = new Map<string, ReturnType<typeof startVertex>>()
  const search = new VertexSearch(project, auth)
  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const route = new URL(req.url ?? '/', 'http://localhost')
    const token = req.headers['x-nexo-runner-token']
    if (req.method !== 'POST' || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) { fail(res, 403); return }
    const signal = new AbortController()
    res.on('close', () => signal.abort())
    const callback = async (path: string, data: Uint8Array | undefined, contentType: string) => fetch(new URL(path, callbacks), {
      method: 'POST', redirect: 'error', body: data as Uint8Array<ArrayBuffer> | undefined, signal: signal.signal,
      headers: { 'content-type': contentType, 'x-nexo-runner-token': token,
        ...(authenticate ? { authorization: 'Bearer ' + await authenticate() } : {}) },
    })
    try {
      const match = /^\/internal\/runner\/([a-z-]+)$/.exec(route.pathname)
      if (match && endpoints.has(match[1])) {
        const data = await body(req, match[1] === 'object' ? maxRunnerObject : 256 * 1024)
        await pipe(await callback(route.pathname + route.search, data.length ? data : undefined,
          match[1] === 'object' ? (data.length ? 'application/gzip' : 'application/octet-stream') : 'application/json'), res)
        return
      }
      const isModel = modelEndpoints.has(route.pathname)
      if (!isModel && !['/internal/search', '/internal/fetch', '/internal/gemini', '/internal/pagespeed'].includes(route.pathname)) { fail(res, 404); return }
      const { launch, payload, betas } = z.object({ launch: launchInput, payload: z.unknown(),
        betas: z.array(z.string().max(100)).max(20).optional() }).strict()
        .parse(JSON.parse((await body(req, isModel ? maxModelRequest : 2_000_000)).toString()))
      const state = await callback('/internal/runner/state', Buffer.from(JSON.stringify(launch)), 'application/json')
      if (!state.ok) { await state.body?.cancel(); fail(res, state.status); return }
      const snapshot = await state.json() as { mission: { model: string; userId?: string; execution?: { provider: string } }; broker?: unknown; measure?: { mode?: string } }
      const { mission } = snapshot
      const policy: BrokerPolicy | undefined = brokerPolicy.safeParse(snapshot.broker).data as BrokerPolicy | undefined
      if (isModel) {
        if (mission.execution?.provider === 'claude-personal') {
          const relay = options.claudePersonal
          if (!relay || launch.userId !== relay.ownerUid || mission.userId !== relay.ownerUid) { fail(res, 403); return }
          const model = models.parse(mission.model)
          const input = z.record(z.string(), z.unknown()).parse(payload)
          await pipe(await fetch(new URL('/v1/messages', relay.url), { method: 'POST', redirect: 'error', signal: signal.signal,
            headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01',
              authorization: 'Bearer ' + await relay.authenticate(), 'x-nexo-owner-uid': relay.ownerUid },
            body: JSON.stringify({ ...input, model }),
          }), res)
          return
        }
        if (mission.execution && mission.execution.provider !== 'gemini') { fail(res, 403); return }
        // P06: con `broker.multi` en sombra se registra la decisión; encendida, se aplica (modelo y esfuerzo por llamada).
        const input = z.record(z.string(), z.unknown()).parse(payload)
        const decision = chooseModel(input.model, mission.model, policy)
        if (decision.mode !== 'off') console.log(JSON.stringify({ event: 'broker.choice', missionId: launch.missionId, endpoint: route.pathname, ...decision }))
        const model = decision.model
        const live = decision.mode === 'on'
        const outputConfig = (input.output_config ?? {}) as Record<string, unknown>
        const forwarded = live ? { ...input, output_config: { ...outputConfig, effort: effortFor(model, outputConfig.effort) } } : payload
        const beta = live ? forwardedBetas(betas, betasAllowed) : []
        let pending = vertex.get(model)
        if (!pending) {
          pending = startVertex(auth, project, model, betasAllowed, options.retries)
          vertex.set(model, pending)
          void pending.catch(() => vertex.delete(model))
        }
        const proxy = await pending
        // P07: limitador por modelo. Si la cola no avanza en 60 s, 429 al SDK (que reintenta) en vez de saturar Vertex.
        const release = await limiter.acquire(model, 60_000, signal.signal)
        if (!release) {
          console.log(JSON.stringify({ event: 'model.throttled', model, missionId: launch.missionId }))
          if (!res.headersSent) res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '5' })
            .end('{"type":"error","error":{"type":"rate_limit_error","message":"Demasiadas llamadas a este modelo."}}')
          return
        }
        res.once('close', release)
        await pipe(await fetch(proxy.url + '/v1/messages', { method: 'POST', headers: {
          'content-type': 'application/json', 'x-api-key': proxy.key, ...(beta.length ? { 'anthropic-beta': beta.join(',') } : {}),
        }, signal: signal.signal, body: JSON.stringify(forwarded), redirect: 'error' }), res)
      } else if (route.pathname === '/internal/gemini') {
        // P06: llamada única a Gemini. Solo con la bandera encendida y con un modelo disponible en el entorno.
        const request = geminiInput.parse(payload)
        if (policy?.mode !== 'on' || !policy.allowed.includes(request.model)) { fail(res, 403); return }
        const result = await gemini(auth, project, request, signal.signal)
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(result))
      } else if (route.pathname === '/internal/pagespeed') {
        // P19: medición real, solo con `measure.pagespeed` encendida para el dueño de la misión.
        if (snapshot.measure?.mode !== 'on' || !options.pagespeed) { fail(res, 403); return }
        const { url, strategies } = pagespeedInput.parse(payload)
        const started = Date.now()
        const result = await measurePageSpeed(url, options.pagespeed, { strategies, signal: AbortSignal.any([signal.signal, AbortSignal.timeout(170_000)]) })
        console.log(JSON.stringify({ event: 'measure.pagespeed', missionId: launch.missionId, host: new URL(url).hostname, ok: result.ok,
          ...(result.ok ? {} : { problem: result.problem, status: result.status }), calls: result.calls, retries: result.retries, ms: Date.now() - started }))
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(result))
      } else {
        const result = route.pathname === '/internal/search' ? await search.search(searchInput.parse(payload), signal.signal)
          : await fetchPublic(z.object({ url: z.url().max(4096) }).strict().parse(payload).url, signal.signal)
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(result))
      }
    } catch (error) { fail(res, error instanceof BodyTooLarge ? 413 : 502) }
  }
  const server = options.tls ? httpsServer(options.tls, handler) : httpServer(handler)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject); server.listen(options.port, options.host, resolve)
  })
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('Proxy no disponible.')
  return { port: addr.port, close: async () => {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    for (const proxy of await Promise.allSettled(vertex.values())) if (proxy.status === 'fulfilled') proxy.value.close()
  } }
}

export async function callbackAuthentication(auth: GoogleAuth, callbacks: URL, audience = callbacks.origin) {
  const client = await auth.getIdTokenClient(audience)
  return () => client.idTokenProvider.fetchIdToken(audience)
}

if (import.meta.main) {
  const callbacks = new URL(process.env.NEXO_CALLBACKS_URL ?? '')
  const project = z.string().regex(/^[a-z][a-z0-9-]{4,62}$/).parse(process.env.GOOGLE_CLOUD_PROJECT)
  const local = process.env.NEXO_RUNNER_PROXY_LOCAL === '1'
  if (local ? (callbacks.protocol !== 'http:' || callbacks.hostname !== '127.0.0.1') : callbacks.protocol !== 'https:') throw new Error('Callbacks no válido.')
  const auth = new GoogleAuth({ credentials: googleCredentials(process.env.GCP_DEV19_SA_KEY), scopes: ['https://www.googleapis.com/auth/cloud-platform'] })
  const authenticate = local ? undefined : await callbackAuthentication(auth, callbacks, process.env.NEXO_CALLBACKS_OIDC_AUDIENCE || undefined)
  const relayConfig = process.env.NEXO_CLAUDE_RELAY_URL
  const relayUrl = relayConfig ? new URL(relayConfig) : undefined
  if (relayUrl && (relayUrl.protocol !== 'https:' || relayUrl.username || relayUrl.password ||
    relayUrl.pathname !== '/' || relayUrl.search || relayUrl.hash)) throw new Error('Relay de Claude no válido.')
  const ownerUid = relayUrl ? userId.parse(process.env.NEXO_CLAUDE_OWNER_UID) : undefined
  const audience = process.env.NEXO_CLAUDE_RELAY_AUDIENCE || relayUrl?.origin
  const relayClient = audience ? await auth.getIdTokenClient(audience) : undefined
  await startBroker({ callbacks, project, auth, host: local ? '127.0.0.1' : '0.0.0.0', port: Number(process.env.PORT ?? 8443),
    authenticate,
    claudePersonal: ownerUid && relayUrl && relayClient && audience ? {
      ownerUid, url: relayUrl, authenticate: () => relayClient.idTokenProvider.fetchIdToken(audience),
    } : undefined,
    tls: local ? undefined : { key: await readFile('/tls/tls.key'), cert: await readFile('/tls/tls.crt') },
    betas: parseBetas(process.env.NEXO_VERTEX_BETAS),
    limiter: new ModelLimiter(parseConcurrency(process.env.NEXO_MODEL_CONCURRENCY), Number(process.env.NEXO_MODEL_CONCURRENCY_DEFAULT) || 32),
    // P19: con clave de API (secreto `NEXO_PAGESPEED_KEY`) o con la identidad del broker y la cuota del proyecto.
    pagespeed: psiClient({ key: process.env.NEXO_PAGESPEED_KEY || undefined, project,
      token: async () => (await auth.getAccessToken()) ?? '' }),
  })
}
