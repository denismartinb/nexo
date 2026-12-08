import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import type { Readable } from 'node:stream'
import type { GoogleAuth } from 'google-auth-library'
import { maxModelRequest } from './transfer.ts'
import { setTimeout as delay } from 'node:timers/promises'
import { maxModelOutputTokens, modelRequestTimeoutMs } from './model-limits.ts'
import { RETRYABLE, backoffMs } from './reliability.ts'

export const opus = 'claude-opus-5-5'

export function googleCredentials(raw?: string) {
  if (!raw) return undefined
  return JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'))
}

/** Motivo legible de un error de Vertex (formato Anthropic o de Google), recortado a 300 caracteres. */
export async function errorReason(stream: Readable | undefined, limit = 4096): Promise<string | undefined> {
  if (!stream || typeof stream[Symbol.asyncIterator] !== 'function') return
  let text = ''
  try {
    for await (const chunk of stream) { text += String(chunk); if (text.length >= limit) break }
  } catch { /* cuerpo ilegible */ }
  let message: unknown
  try {
    const data = JSON.parse(text)
    const first = Array.isArray(data) ? data[0] : data
    message = first?.error?.message ?? first?.message
  } catch { message = text }
  return typeof message === 'string' && message.trim() ? message.replace(/\s+/g, ' ').trim().slice(0, 300) : undefined
}

export async function startVertex(auth: GoogleAuth, project: string, model = opus, betas: Set<string> = new Set(), retries = 3) {
  const client = await auth.getClient()
  const key = randomBytes(32).toString('base64url')
  const server = createServer(async (req, res) => {
    const fail = (status: number, message: string) => {
      if (res.headersSent) { res.destroy(); return }
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ type: 'error', error: { type: status === 429 ? 'rate_limit_error' : 'api_error', message } }))
    }
    if (req.headers['x-api-key'] !== key && req.headers.authorization !== 'Bearer ' + key) {
      fail(401, 'Identidad local no válida.'); return
    }
    if (req.method !== 'POST' || new URL(req.url ?? '/', 'http://localhost').pathname !== '/v1/messages') {
      fail(404, 'Ruta no disponible.'); return
    }
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    try {
      const chunks: Buffer[] = []
      let bytes = 0
      for await (const chunk of req) {
        bytes += chunk.length
        if (bytes > maxModelRequest) { fail(413, 'Solicitud demasiado grande.'); return }
        chunks.push(chunk)
      }
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (!Number.isSafeInteger(input.max_tokens) || input.max_tokens < 1 || input.max_tokens > maxModelOutputTokens) {
        fail(400, 'El límite de salida del modelo no es válido.'); return
      }
      delete input.model
      // P06: solo llegan a Vertex las betas de la lista (el broker ya filtró). Sin la de gestión de contexto, su campo sobra.
      const header = String(req.headers['anthropic-beta'] ?? '').split(',').map(b => b.trim()).filter(b => betas.has(b))
      if (!header.some(b => b.startsWith('context-management'))) delete input.context_management
      input.anthropic_version = 'vertex-2023-10-16'
      if (input.thinking?.display === 'updates') input.thinking.display = 'summarized'
      for (const message of input.messages) delete message.output_config
      const method = input.stream ? 'streamRawPredict?alt=sse' : 'rawPredict'
      // P07: 429/503/529 se reintentan con el mismo modelo (hasta 3 veces, con espera) antes de devolver nada al SDK.
      let response!: Awaited<ReturnType<typeof client.request<Readable>>>
      for (let attempt = 0; ; attempt++) {
        try {
          response = await client.request<Readable>({
            url: `https://aiplatform.googleapis.com/v1/projects/${project}/locations/global/publishers/anthropic/models/${model}:${method}`,
            method: 'POST', data: input, responseType: 'stream', ...(header.length ? { headers: { 'anthropic-beta': header.join(',') } } : {}),
            signal: controller.signal, timeout: modelRequestTimeoutMs, retry: false,
          })
          break
        } catch (error) {
          const failed = (error as { response?: { status?: number; data?: Readable; headers?: Headers | Record<string, string> } }).response
          if (!failed?.status || !RETRYABLE.has(failed.status) || attempt >= retries || controller.signal.aborted) throw error
          failed.data?.destroy?.()
          const headers = failed.headers
          const retryAfter = headers instanceof Headers ? headers.get('retry-after') : headers?.['retry-after']
          const wait = backoffMs(attempt + 1, retryAfter)
          console.log(JSON.stringify({ event: 'model.retry', model, status: failed.status, attempt: attempt + 1, waitMs: wait }))
          await delay(wait, undefined, { signal: controller.signal })
        }
      }
      res.writeHead(response.status, { 'content-type': response.headers.get('content-type') ?? 'application/json' })
      await pipeline(response.data, res)
    } catch (error) {
      const status = (error as { response?: { status?: number; data?: Readable } }).response?.status
      const stream = (error as { response?: { data?: Readable } }).response?.data
      // Un 4xx de Vertex (salvo 429) es un fallo de la petición: su motivo queda en el registro y vuelve a quien llamó.
      const reason = status && status >= 400 && status < 500 && status !== 429 ? await errorReason(stream) : undefined
      stream?.destroy?.()
      if (reason) console.log(JSON.stringify({ event: 'model.error', model, status, reason }))
      fail(status ?? 502, reason ?? 'El modelo no ha podido completar la solicitud.')
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('No se pudo abrir el modelo.')
  return { url: `http://127.0.0.1:${addr.port}`, key, close: () => { server.closeAllConnections(); server.close() } }
}
