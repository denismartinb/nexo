import { readFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { createServer as httpServer } from 'node:http'
import { isAbsolute } from 'node:path'
import { query } from '@anthropic-ai/claude-agent-sdk'
import { OAuth2Client } from 'google-auth-library'
import { Session, WorkerError } from './session.mjs'

const cli = process.env.NEXO_CLAUDE_CLI ?? '/opt/nexo/node_modules/.bin/claude'
const profile = process.env.NEXO_CLAUDE_HOME ?? '/profile'
const allowCodes = process.env.NEXO_ENABLE_CLAUDE_CODES === 'true'
const audience = process.env.NEXO_CLAUDE_AUDIENCE
const caller = process.env.NEXO_CLAUDE_CALLER
const tlsDir = process.env.NEXO_CLAUDE_TLS_DIR
const localPreview = process.env.NEXO_LOCAL_PREVIEW === 'true'
if (!isAbsolute(cli) || !isAbsolute(profile) || (!localPreview && (!audience || !caller || !tlsDir)) || (localPreview && allowCodes)) throw Error('Configuración de worker inválida.')

const verify = new OAuth2Client()
const session = new Session({ command: cli, profile, allowCodes })
function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  res.end(JSON.stringify(data))
}
async function body(req) {
  if (req.headers['content-type'] !== 'application/json' || req.headers['content-encoding']) throw new WorkerError(415, 'Se requiere JSON.')
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 48_000) throw new WorkerError(413, 'Solicitud demasiado grande.')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new WorkerError(400, 'Solicitud no válida.') }
}

async function model({ instruction, input, json: structured }) {
  if (typeof instruction !== 'string' || !instruction || instruction.length > 3000 || typeof structured !== 'boolean') {
    throw new WorkerError(400, 'Solicitud no válida.')
  }
  return session.run(async () => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 25_000)
    const sdk = query({ prompt: JSON.stringify(input ?? null), options: {
      cwd: '/tmp', env: session.env(), pathToClaudeCodeExecutable: cli,
      tools: [], allowedTools: [], settingSources: [], strictMcpConfig: true, mcpServers: {},
      persistSession: false, maxTurns: 1, abortController: controller,
      systemPrompt: instruction + '\nSolo texto. No tienes herramientas ni permiso para actuar fuera de esta conversación.'
        + (structured ? ' Devuelve solo JSON válido, sin bloques Markdown.' : ''),
    } })
    try {
      for await (const msg of sdk) {
        if (msg.type === 'rate_limit_event' && msg.rate_limit_info?.status === 'rejected') throw new WorkerError(429, 'Cuota agotada.')
        if (msg.type === 'assistant' && msg.error === 'rate_limit') throw new WorkerError(429, 'Cuota agotada.')
        if (msg.type === 'result' && msg.subtype === 'success' && !msg.is_error && msg.result.trim()) {
          return { text: msg.result.slice(0, 18_000) }
        }
      }
      throw new WorkerError(502, 'Claude no devolvió contenido.')
    } finally { clearTimeout(timeout); sdk.close() }
  })
}

async function handle(req, res) {
  try {
    if (req.method === 'GET' && req.url === '/health') return json(res, 200, { ok: true })
    if (!localPreview) {
      try {
        const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1]
        if (!token) throw Error()
        const payload = (await verify.verifyIdToken({ idToken: token, audience })).getPayload()
        if (payload?.email !== caller || payload?.email_verified !== true) throw Error()
      } catch { throw new WorkerError(401, 'Identidad no autorizada.') }
    }
    if (req.method === 'GET' && req.url === '/session') return json(res, 200, await session.status())
    if (req.method === 'POST' && req.url === '/session/start') return json(res, 200, await session.start())
    if (req.method === 'POST' && req.url === '/session/code') {
      if (!allowCodes) throw new WorkerError(403, 'No se ha habilitado el uso de códigos reales.')
      const { attempt, code } = (await body(req)) ?? {}
      session.submit(attempt, code)
      return json(res, 202, { state: 'connecting' })
    }
    if (req.method === 'POST' && req.url === '/session/disconnect') return json(res, 200, await session.disconnect())
    if (req.method === 'POST' && req.url === '/model') return json(res, 200, await model((await body(req)) ?? {}))
    return json(res, 404, { error: 'Ruta inexistente.' })
  } catch (err) {
    if (err instanceof WorkerError) return json(res, err.status, { error: err.message })
    return json(res, 502, { error: 'El worker no completó la solicitud.' })
  }
}

const server = localPreview ? httpServer(handle) : createServer({
  cert: await readFile(tlsDir + '/tls.crt'), key: await readFile(tlsDir + '/tls.key'), minVersion: 'TLSv1.2',
}, handle)
server.requestTimeout = 40_000
server.listen(8443, localPreview ? '127.0.0.1' : '0.0.0.0')
