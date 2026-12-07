import { randomBytes } from 'node:crypto'
import { createServer, type ServerResponse } from 'node:http'
import { body, pipe } from './broker.ts'
import type { RunnerHttp } from './remote.ts'
import { modelRequestTimeoutMs } from './model-limits.ts'
import { ResponseUsage, type ModelReceipts } from './usage-receipts.ts'

const blockedBody = '{"type":"error","error":{"type":"invalid_request_error","message":"Consumo no confirmado o presupuesto agotado."}}'

// Reenvía la respuesta y retiene message_stop hasta que su recibo esté confirmado.
async function meter(response: Response, res: ServerResponse, receipts: ModelReceipts) {
  const usage = new ResponseUsage()
  const type = response.headers.get('content-type') ?? 'application/json'
  res.writeHead(response.status, { 'content-type': type, 'cache-control': 'no-store' })
  if (!response.body) { res.end(); return }
  const decoder = new TextDecoder()
  const reader = response.body.getReader()
  const write = (chunk: Uint8Array) => new Promise<void>((resolve, reject) => res.write(chunk, error => error ? reject(error) : resolve()))
  let settled = false
  try {
    if (!type.includes('text/event-stream')) {
      const chunks: Uint8Array[] = []
      for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value) }
      const bytes = Buffer.concat(chunks)
      if (response.ok) usage.json(bytes.toString())
      settled = true
      await receipts.confirm(usage)
      res.end(bytes)
      return
    }
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (response.ok && usage.push(decoder.decode(value, { stream: true })) && !settled) {
        settled = true
        await receipts.confirm(usage)
      }
      await write(value)
    }
    res.end()
  } catch (error) {
    if (!settled) {
      settled = true
      // Respuesta cortada (cierre del SDK, SIGTERM o red): se cobra lo que ya consta.
      await receipts.confirm(usage).catch(() => {})
    }
    throw error
  } finally {
    await reader.cancel().catch(() => {})
    if (!settled && response.ok) await receipts.confirm(usage).catch(() => {})
  }
}

export async function startModelRelay(http: RunnerHttp, receipts?: ModelReceipts) {
  const key = randomBytes(32).toString('base64url')
  const server = createServer(async (req, res) => {
    if (req.headers['x-api-key'] !== key && req.headers.authorization !== 'Bearer ' + key) { res.writeHead(401).end(); return }
    if (req.method !== 'POST' || new URL(req.url ?? '/', 'http://localhost').pathname !== '/v1/messages') { res.writeHead(404).end(); return }
    // 400: el SDK no reintenta, así que no se genera gasto nuevo sin recibo confirmado.
    if (receipts?.blocked) { res.writeHead(400, { 'content-type': 'application/json' }).end(blockedBody); return }
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    try {
      const payload = JSON.parse((await body(req, 1_900_000)).toString())
      const response = await http.post('/internal/model', { launch: http.launch, payload },
        AbortSignal.any([controller.signal, AbortSignal.timeout(modelRequestTimeoutMs)]))
      if (receipts) await meter(response, res, receipts)
      else await pipe(response, res)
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
