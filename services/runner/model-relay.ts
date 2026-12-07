import { randomBytes } from 'node:crypto'
import { createServer, type ServerResponse } from 'node:http'
import { body, pipe } from './broker.ts'
import type { RunnerHttp } from './remote.ts'
import { modelRequestTimeoutMs } from './model-limits.ts'
import { ResponseUsage, type CallMeta, type ModelReceipts } from './usage-receipts.ts'

const blockedBody = '{"type":"error","error":{"type":"invalid_request_error","message":"Consumo no confirmado o presupuesto agotado."}}'

// Reenvía la respuesta y retiene message_stop hasta que su recibo esté confirmado.
async function meter(response: Response, res: ServerResponse, receipts: ModelReceipts, meta: CallMeta, onStop?: (reason?: string) => void) {
  const usage = new ResponseUsage()
  usage.meta = meta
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
      onStop?.(usage.stopReason)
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
    onStop?.(usage.stopReason)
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

/** Esfuerzo pedido (sin él, el modelo usa el suyo por defecto) y reintentos del SDK según su cabecera. */
export function callMeta(payload: unknown, retryHeader: string | string[] | undefined, status: number, latencyMs: number): CallMeta {
  const effort = (payload as { output_config?: { effort?: unknown } } | null)?.output_config?.effort
  const retries = Number(Array.isArray(retryHeader) ? retryHeader[0] : retryHeader)
  return { effort: typeof effort === 'string' ? effort : 'default', retries: Number.isSafeInteger(retries) && retries >= 0 ? retries : 0, status, latencyMs }
}

/** P07: lo que el relay ha visto del modelo en el turno en curso. El runner lo usa para decidir la reserva. */
export type RelayHealth = { overloaded?: number; refusals: number }

export async function startModelRelay(http: RunnerHttp, receipts?: ModelReceipts) {
  const key = randomBytes(32).toString('base64url')
  const health: RelayHealth = { refusals: 0 }
  const server = createServer(async (req, res) => {
    if (req.headers['x-api-key'] !== key && req.headers.authorization !== 'Bearer ' + key) { res.writeHead(401).end(); return }
    if (req.method !== 'POST' || new URL(req.url ?? '/', 'http://localhost').pathname !== '/v1/messages') { res.writeHead(404).end(); return }
    // 400: el SDK no reintenta, así que no se genera gasto nuevo sin recibo confirmado.
    if (receipts?.blocked) { res.writeHead(400, { 'content-type': 'application/json' }).end(blockedBody); return }
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    try {
      const payload = JSON.parse((await body(req, 1_900_000)).toString())
      const started = Date.now()
      // P06: las cabeceras beta viajan en el sobre; el broker decide cuáles llegan a Vertex.
      const betaHeader = req.headers['anthropic-beta']
      const betas = (Array.isArray(betaHeader) ? betaHeader.join(',') : betaHeader ?? '').split(',').map(b => b.trim()).filter(Boolean).slice(0, 20)
      const response = await http.post('/internal/model', { launch: http.launch, payload, ...(betas.length ? { betas } : {}) },
        AbortSignal.any([controller.signal, AbortSignal.timeout(modelRequestTimeoutMs)]))
      const meta = callMeta(payload, req.headers['x-stainless-retry-count'], response.status, Date.now() - started)
      // Las llamadas fallidas no tienen recibo (no hay tokens), pero sí registro.
      if (!response.ok) console.log(JSON.stringify({ event: 'model.call', missionId: http.launch.missionId, ok: false, ...meta }))
      // Tras los reintentos del broker, un 429/503/529 aquí es saturación persistente; un 2xx la despeja.
      if ([429, 503, 529].includes(response.status)) health.overloaded = response.status
      else if (response.ok) health.overloaded = undefined
      const onStop = (reason?: string) => {
        if (reason !== 'refusal') return
        health.refusals++
        console.log(JSON.stringify({ event: 'model.refusal', missionId: http.launch.missionId }))
      }
      if (receipts) await meter(response, res, receipts, meta, onStop)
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
  return { key, url: 'http://127.0.0.1:' + addr.port, health, close: () => { server.closeAllConnections(); server.close() } }
}
