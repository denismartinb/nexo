import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { GoogleAuth } from 'google-auth-library'

// Local spike only. Credentials stay in this process, never in the SDK child,
// a credentials file, transcripts, command arguments or request logs.
export async function vertexProxy() {
  const raw = process.env.GCP_DEV19_SA_KEY
  const credentials = raw ? JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString()) : undefined
  const client = await new GoogleAuth({ credentials, scopes: ['https://www.googleapis.com/auth/cloud-platform'] }).getClient()
  const key = randomBytes(32).toString('base64url')
  const requests = []
  const server = createServer(async (req, res) => {
    const respond = (status, message) => {
      if (res.headersSent) return res.destroy()
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ type: 'error', error: { type: status >= 500 ? 'api_error' : status === 429 ? 'rate_limit_error' : 'invalid_request_error', message } }))
    }
    if (req.headers['x-api-key'] !== key && req.headers.authorization !== 'Bearer ' + key) return respond(401, 'Local spike identity required')
    if (req.method !== 'POST' || new URL(req.url, 'http://localhost').pathname !== '/v1/messages') return respond(501, 'Unsupported spike endpoint')
    if (requests.length >= 20) return respond(403, 'Spike request cap reached')
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 90_000)
    res.on('close', () => controller.abort())
    try {
      let body = ''
      for await (const chunk of req) {
        body += chunk
        if (body.length > 2_000_000) throw Error('Request too large')
      }
      const input = JSON.parse(body)
      const requestedModel = input.model
      const model = 'claude-opus-5-5'
      delete input.model
      input.anthropic_version = 'vertex-2023-10-16'
      // Native Claude Code uses API features not yet accepted by Vertex.
      delete input.context_management
      if (input.thinking?.display === 'updates') input.thinking.display = 'summarized'
      for (const message of input.messages) delete message.output_config
      input.max_tokens = Math.min(input.max_tokens, 4096)
      const entry = { requestedModel, stream: !!input.stream, at: Date.now() }
      requests.push(entry)
      console.log('Vertex request', requests.length, requestedModel, 'stream:', !!input.stream)
      console.log('Request shape', JSON.stringify({ keys: Object.keys(input), max_tokens: input.max_tokens, thinking: input.thinking, output_config: input.output_config, tools: input.tools?.map(tool => ({ name: tool.name, type: tool.type })) }))
      const method = input.stream ? 'streamRawPredict?alt=sse' : 'rawPredict'
      const response = await client.request({
        url: `https://aiplatform.googleapis.com/v1/projects/mov-dev19/locations/global/publishers/anthropic/models/${model}:${method}`,
        method: 'POST', data: input, responseType: 'stream', signal: controller.signal,
      })
      res.writeHead(response.status, { 'content-type': response.headers.get('content-type') ?? 'application/json' })
      let pending = ''
      const decoder = new TextDecoder()
      response.data.on('data', chunk => {
        pending += decoder.decode(chunk, { stream: true })
        let index
        while ((index = pending.indexOf('\n')) >= 0) {
          const line = pending.slice(0, index)
          pending = pending.slice(index + 1)
          if (!line.startsWith('data: ')) continue
          try {
            const event = JSON.parse(line.slice(6))
            if (event.type === 'message_start') entry.usage = event.message.usage
            if (event.type === 'message_delta') entry.usage = { ...entry.usage, ...event.usage }
            if (event.type === 'message_stop') entry.completed = true
            if (event.content_block?.type === 'web_search_tool_result') entry.serverSearchResult = true
          } catch {}
        }
      })
      response.data.on('error', () => res.destroy())
      response.data.on('end', () => clearTimeout(timer))
      response.data.pipe(res)
    } catch (error) {
      const data = error.response?.data
      let description = data?.error?.message ?? (Array.isArray(data) ? data[0]?.error?.message : undefined) ?? error.message ?? 'Vertex request failed'
      if (error.response?.data?.[Symbol.asyncIterator]) {
        let data = ''
        for await (const chunk of error.response.data) { data += chunk; if (data.length > 8000) break }
        try { description = JSON.parse(data).error?.message ?? description } catch {}
      }
      console.log('Vertex failure', error.response?.status ?? 502, description.slice(0, 1000))
      respond(error.response?.status ?? 502, description)
      clearTimeout(timer)
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${server.address().port}`, key, requests,
    close: () => { server.closeAllConnections(); server.close() } }
}
