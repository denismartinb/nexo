import { createServer } from 'node:http'
import { inspectProject, previewInput } from './project-preview.mjs'

let busy = false
function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}

const server = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') return send(res, 200, { ok: true })
  if (req.method !== 'POST' || req.url !== '/check') return send(res, 404, {})
  if (busy) return send(res, 503, {})
  busy = true
  try {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 750_000) return send(res, 413, {})
      chunks.push(chunk)
    }
    let input
    try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); previewInput(input) }
    catch { return send(res, 422, {}) }
    return send(res, 200, await inspectProject(input, 'restricted-pod'))
  } catch { return send(res, 502, {}) }
  finally { busy = false }
})
server.requestTimeout = 10_000
server.listen(8080, '0.0.0.0')
