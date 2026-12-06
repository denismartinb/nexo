import { createServer as httpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as httpsServer } from 'node:https'
import { readFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'
import { searchInput, VertexSearch } from './search.ts'
import { fetchPublic } from './tools/web-fetch.ts'
import { googleCredentials, startVertex } from './vertex.ts'
import { maxRunnerObject, maxModelRequest } from './transfer.ts'

const endpoints = new Set(['state', 'inputs', 'connector', 'browser', 'signals', 'checkpoint', 'budget', 'turn', 'effect', 'object', 'delivery'])
const modelEndpoints = new Set(['/internal/model', '/internal/runner/review', '/internal/runner/revise'])
const models = z.enum(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'])
class BodyTooLarge extends Error {}
const launchInput = z.object({ userId: z.string().regex(/^[\w-]{1,128}$/),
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
}) {
  const { callbacks, project, auth, authenticate } = options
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
      const match = /^\/internal\/runner\/([a-z]+)$/.exec(route.pathname)
      if (match && endpoints.has(match[1])) {
        const data = await body(req, match[1] === 'object' ? maxRunnerObject : 256 * 1024)
        await pipe(await callback(route.pathname + route.search, data.length ? data : undefined,
          match[1] === 'object' ? (data.length ? 'application/gzip' : 'application/octet-stream') : 'application/json'), res)
        return
      }
      const isModel = modelEndpoints.has(route.pathname)
      if (!isModel && !['/internal/search', '/internal/fetch'].includes(route.pathname)) { fail(res, 404); return }
      const { launch, payload } = z.object({ launch: launchInput, payload: z.unknown() }).strict()
        .parse(JSON.parse((await body(req, isModel ? maxModelRequest : 2_000_000)).toString()))
      const state = await callback('/internal/runner/state', Buffer.from(JSON.stringify(launch)), 'application/json')
      if (!state.ok) { await state.body?.cancel(); fail(res, state.status); return }
      const model = models.parse((await state.json() as { mission: { model: string } }).mission.model)
      if (isModel) {
        let pending = vertex.get(model)
        if (!pending) {
          pending = startVertex(auth, project, model)
          vertex.set(model, pending)
          void pending.catch(() => vertex.delete(model))
        }
        const proxy = await pending
        await pipe(await fetch(proxy.url + '/v1/messages', { method: 'POST', headers: {
          'content-type': 'application/json', 'x-api-key': proxy.key,
        }, signal: signal.signal, body: JSON.stringify(payload), redirect: 'error' }), res)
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

if (import.meta.main) {
  const callbacks = new URL(process.env.NEXO_CALLBACKS_URL ?? '')
  const project = z.string().regex(/^[a-z][a-z0-9-]{4,62}$/).parse(process.env.GOOGLE_CLOUD_PROJECT)
  const local = process.env.NEXO_RUNNER_PROXY_LOCAL === '1'
  if (local ? (callbacks.protocol !== 'http:' || callbacks.hostname !== '127.0.0.1') : callbacks.protocol !== 'https:') throw new Error('Callbacks no válido.')
  const auth = new GoogleAuth({ credentials: googleCredentials(process.env.GCP_DEV19_SA_KEY), scopes: ['https://www.googleapis.com/auth/cloud-platform'] })
  const client = local ? undefined : await auth.getIdTokenClient(callbacks.origin)
  await startBroker({ callbacks, project, auth, host: local ? '127.0.0.1' : '0.0.0.0', port: Number(process.env.PORT ?? 8443),
    authenticate: client ? () => client.idTokenProvider.fetchIdToken(callbacks.origin) : undefined,
    tls: local ? undefined : { key: await readFile('/tls/tls.key'), cert: await readFile('/tls/tls.crt') },
  })
}
