import { WorkerError } from './session.mjs'

export async function readModelResult(sdk, signal, progress) {
  try {
    for await (const msg of sdk) {
      if (signal.aborted) break
      if (msg.type === 'stream_event' && msg.event.type === 'content_block_delta' && msg.event.delta.type === 'text_delta') {
        progress?.(msg.event.delta.text)
      }
      if (msg.type === 'rate_limit_event' && msg.rate_limit_info?.status === 'rejected' ||
          msg.type === 'assistant' && msg.error === 'rate_limit') throw new WorkerError(429, 'Cuota agotada.')
      if (msg.type === 'assistant' && msg.error === 'authentication_failed') throw new WorkerError(409, 'Claude no disponible.')
      if (msg.type === 'result' && ['max_tokens', 'model_context_window_exceeded'].includes(msg.stop_reason)) throw new WorkerError(422, 'Salida incompleta.')
      if (msg.type === 'result' && msg.subtype === 'success' && !msg.is_error && msg.result.trim()) {
        if (msg.result.length > 18_000) throw new WorkerError(422, 'Salida incompleta.')
        return { text: msg.result }
      }
    }
  } catch (error) {
    if (error instanceof WorkerError) throw error
    if (!signal.aborted) throw new WorkerError(502, 'Falló el proceso de Claude.')
  }
  if (signal.aborted) throw new WorkerError(504, 'Claude superó el tiempo de respuesta.')
  throw new WorkerError(502, 'Claude no devolvió contenido.')
}
