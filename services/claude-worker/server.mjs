import { readFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { createServer as httpServer } from 'node:http'
import { isAbsolute } from 'node:path'
import { query } from '@anthropic-ai/claude-agent-sdk'
import { OAuth2Client } from 'google-auth-library'
import { Session, WorkerError } from './session.mjs'
import { readModelResult } from './model-result.mjs'
import { isWorkerCaller, workerCallers } from './callers.mjs'
import { createMessagesRelay } from './messages.mjs'
import { isRunnerUserId } from './runner-user-id.mjs'

const cli = process.env.NEXO_CLAUDE_CLI ?? '/opt/nexo/node_modules/.bin/claude'
const profile = process.env.NEXO_CLAUDE_HOME ?? '/profile'
const allowCodes = process.env.NEXO_ENABLE_CLAUDE_CODES === 'true'
const audience = process.env.NEXO_CLAUDE_AUDIENCE
const callers = workerCallers(process.env.NEXO_WORKER_ALLOWED_CALLERS, process.env.NEXO_CLAUDE_CALLER)
const tlsDir = process.env.NEXO_CLAUDE_TLS_DIR
const localPreview = process.env.NEXO_LOCAL_PREVIEW === 'true'
const enableMessagesRelay = process.env.NEXO_ENABLE_MESSAGES_RELAY === '1'
const ownerUid = process.env.NEXO_CLAUDE_OWNER_UID
if (!isAbsolute(cli) || !isAbsolute(profile) || (!localPreview && (!audience || !callers.size || !tlsDir)) || (localPreview && allowCodes)) throw Error('Configuración de worker inválida.')
if (enableMessagesRelay && (localPreview || !isRunnerUserId(ownerUid))) throw Error('Configuración del relay inválida.')

const verify = new OAuth2Client()
const session = new Session({ command: cli, profile, allowCodes })
const relay = enableMessagesRelay ? createMessagesRelay({ profile, ownerUid }) : undefined
function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  res.end(JSON.stringify(data))
}
async function body(req, max = 48_000) {
  if (req.headers['content-type'] !== 'application/json' || req.headers['content-encoding']) throw new WorkerError(415, 'Se requiere JSON.')
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > max) throw new WorkerError(413, 'Solicitud demasiado grande.')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new WorkerError(400, 'Solicitud no válida.') }
}

async function model({ instruction, input, json: structured, search }, signal, progress) {
  if (typeof instruction !== 'string' || !instruction || instruction.length > 3000 || typeof structured !== 'boolean') {
    throw new WorkerError(400, 'Solicitud no válida.')
  }
  return session.run(async () => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 300_000)
    const combined = AbortSignal.any([controller.signal, signal])
    let sdk
    try {
      sdk = query({ prompt: JSON.stringify(input ?? null), options: {
        cwd: '/tmp', env: session.env(), pathToClaudeCodeExecutable: cli,
        tools: search === true ? ['WebSearch'] : [], allowedTools: search === true ? ['WebSearch'] : [],
        settingSources: [], strictMcpConfig: true, mcpServers: {},
        persistSession: false, maxTurns: search === true ? 4 : 1, abortController: controller, includePartialMessages: !!progress,
        systemPrompt: instruction + (search === true ? '\nPara hechos recientes puedes usar exclusivamente WebSearch; si no está disponible, dilo.' : '\nSolo texto. No tienes herramientas ni permiso para actuar fuera de esta conversación.')
          + (structured ? ' Devuelve solo JSON válido, sin bloques Markdown.' : ''),
      } })
      if (combined.aborted) controller.abort()
      const abort = () => controller.abort()
      signal.addEventListener('abort', abort, { once: true })
      try { return await readModelResult(sdk, combined, progress) }
      finally { signal.removeEventListener('abort', abort) }
    } finally { clearTimeout(timeout); sdk?.close() }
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
        if (!isWorkerCaller(payload, callers)) throw Error()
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
    if (req.method === 'POST' && req.url === '/v1/messages' && relay) {
      const connection = new AbortController()
      res.once('close', () => connection.abort())
      const signal = AbortSignal.any([connection.signal, AbortSignal.timeout(300_000)])
      return await session.run(() => relay(req.headers['x-nexo-owner-uid'], () => body(req, 2_000_000), res, signal), { profileOnly: true })
    }
    if (req.method === 'POST' && req.url === '/model') {
      const input = (await body(req, 512_000)) ?? {}
      const connection = new AbortController()
      res.once('close', () => connection.abort())
      if (req.headers.accept !== 'application/x-ndjson') return json(res, 200, await model(input, connection.signal))
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
      const write = data => { if (!res.destroyed) res.write(JSON.stringify(data) + '\n') }
      write({ type: 'heartbeat' })
      const heartbeat = setInterval(() => write({ type: 'heartbeat' }), 8000)
      let sent = 0
      try {
        const result = await model(input, connection.signal, req.headers['x-nexo-preview'] === '1' && !input.json ? delta => {
          const text = delta.slice(0, Math.max(0, (input.search === true ? 18_000 : 3200) - sent))
          sent += text.length
          if (text) write({ type: 'delta', text })
        } : undefined)
        write({ type: 'result', text: result.text })
      } catch (error) {
        const status = error instanceof WorkerError ? error.status : 502
        console.warn(JSON.stringify({ event: 'claude.model.failed', status }))
        write({ type: 'error', status })
      } finally { clearInterval(heartbeat); res.end() }
      return
    }
    return json(res, 404, { error: 'Ruta inexistente.' })
  } catch (err) {
    if (res.destroyed) return
    if (res.headersSent) { res.destroy(); return }
    if (req.url === '/model') console.warn(JSON.stringify({ event: 'claude.model.failed', status: err instanceof WorkerError ? err.status : 502 }))
    if (err instanceof WorkerError) return json(res, err.status, { error: err.message })
    return json(res, 502, { error: 'El worker no completó la solicitud.' })
  }
}

const server = localPreview ? httpServer(handle) : createServer({
  cert: await readFile(tlsDir + '/tls.crt'), key: await readFile(tlsDir + '/tls.key'), minVersion: 'TLSv1.2',
}, handle)
server.requestTimeout = 330_000
server.listen(8443, localPreview ? '127.0.0.1' : '0.0.0.0')
