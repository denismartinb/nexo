import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { body, pipe } from './broker.ts'
import type { RunnerHttp } from './remote.ts'
import { modelRequestTimeoutMs } from './model-limits.ts'

export async function startModelRelay(http: RunnerHttp) {
  const key = randomBytes(32).toString('base64url')
  const server = createServer(async (req, res) => {
    if (req.headers['x-api-key'] !== key && req.headers.authorization !== 'Bearer ' + key) { res.writeHead(401).end(); return }
    if (req.method !== 'POST' || new URL(req.url ?? '/', 'http://localhost').pathname !== '/v1/messages') { res.writeHead(404).end(); return }
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    try {
      const payload = JSON.parse((await body(req, 1_900_000)).toString())
      const response = await http.post('/internal/model', { launch: http.launch, payload },
        AbortSignal.any([controller.signal, AbortSignal.timeout(modelRequestTimeoutMs)]))
      await pipe(response, res)
    } catch {
      if (res.headersSent) res.destroy()
      else res.writeHead(502, { 'content-type': 'application/json' }).end('{"type":"error","error":{"type":"api_error","message":"Modelo no disponible."}}')
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject); server.listen(0, '127.0.0.1', resolve)
  })
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('Modelo no disponible.')
  return { key, url: 'http://127.0.0.1:' + addr.port, close: () => { server.closeAllConnections(); server.close() } }
}
