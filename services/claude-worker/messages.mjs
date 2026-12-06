import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { WorkerError } from './session.mjs'
import { isRunnerUserId } from './runner-user-id.mjs'

const tokenUrl = 'https://platform.claude.com/v1/oauth/token'
const messagesUrl = 'https://api.anthropic.com/v1/messages'
const cliClientId = '9d1c250a-e61b-44d9-88ed-5944d1962f5e'
const validToken = value => typeof value === 'string' && value.length <= 4096 && /^[\w.~-]+$/.test(value)
const unavailable = () => new WorkerError(409, 'Perfil de Claude no disponible.')
const upstreamError = (status = 502) => new WorkerError(status, 'Anthropic no completó la solicitud.')

async function readProfile(path) {
  let file
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > 1_048_576 || (stat.mode & 0o077) !== 0) throw unavailable()
    return JSON.parse(await file.readFile('utf8'))
  } catch {
    throw unavailable()
  } finally { await file?.close() }
}

async function updateProfile(path, profile) {
  const pending = path + '.' + randomUUID()
  try {
    await writeFile(pending, JSON.stringify(profile), { mode: 0o600, flag: 'wx' })
    await rename(pending, path)
  } finally { await rm(pending, { force: true }) }
}

async function* redactCredentials(source, tokens) {
  let suffix = ''
  const decoder = new TextDecoder()
  const secrets = [...new Set(tokens.filter(validToken))].sort((a, b) => b.length - a.length)
  for await (const chunk of source) {
    let text = suffix + decoder.decode(chunk, { stream: true })
    for (const token of secrets) text = text.replaceAll(token, '[REDACTED]')
    let length = 0
    for (const token of secrets) {
      for (let i = Math.min(token.length - 1, text.length); i > length; i--) {
        if (text.endsWith(token.slice(0, i))) { length = i; break }
      }
    }
    suffix = text.slice(text.length - length)
    if (text.length > length) yield text.slice(0, text.length - length)
  }
  yield suffix + decoder.decode()
}

export function createMessagesRelay({ profile, ownerUid, request = fetch, now = Date.now }) {
  if (!isRunnerUserId(ownerUid)) throw Error('Configuración del relay inválida.')
  const path = join(profile, '.claude', '.credentials.json')
  let profileQueue = Promise.resolve()
  async function readOrRefresh(rejected) {
    const saved = await readProfile(path)
    const credentials = saved?.claudeAiOauth
    if (!validToken(credentials?.accessToken) || !Number.isFinite(credentials.expiresAt)) throw unavailable()
    if (credentials.expiresAt > now() + 60_000 && credentials.accessToken !== rejected) return credentials
    if (!validToken(credentials.refreshToken) || !Array.isArray(credentials.scopes) ||
        !credentials.scopes.length || !credentials.scopes.every(scope => typeof scope === 'string' && /^[\w:-]+$/.test(scope))) throw unavailable()
    const response = await request(tokenUrl, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: credentials.refreshToken,
        client_id: cliClientId, scope: credentials.scopes.join(' ') }),
    })
    if (!response.ok) { await response.body?.cancel(); throw upstreamError(response.status === 429 ? 429 : 502) }
    const next = await response.json()
    const expiresAt = now() + next?.expires_in * 1000
    if (!validToken(next?.access_token) || (next.refresh_token !== undefined && !validToken(next.refresh_token)) ||
        !Number.isFinite(next.expires_in) || !Number.isFinite(expiresAt) || next.expires_in <= 0) throw upstreamError()
    const updated = { ...credentials, accessToken: next.access_token,
      refreshToken: next.refresh_token ?? credentials.refreshToken, expiresAt,
      ...(typeof next.scope === 'string' ? { scopes: next.scope.split(/\s+/).filter(Boolean) } : {}),
      ...(Number.isFinite(next.refresh_token_expires_in) ?
        { refreshTokenExpiresAt: now() + next.refresh_token_expires_in * 1000 } : {}),
    }
    await updateProfile(path, { ...saved, claudeAiOauth: updated })
    return updated
  }
  function getCredentials(rejected) {
    const result = profileQueue.then(() => readOrRefresh(rejected))
    profileQueue = result.then(() => {}, () => {})
    return result
  }

  return async (uid, readInput, res, signal) => {
    if (uid !== ownerUid) throw new WorkerError(403, 'Identidad no autorizada.')
    const input = await readInput()
    if (!input || typeof input.model !== 'string' || !Array.isArray(input.messages) ||
        !Number.isSafeInteger(input.max_tokens) || input.max_tokens < 1 ||
        (input.stream !== undefined && typeof input.stream !== 'boolean')) throw new WorkerError(400, 'Solicitud no válida.')
    const send = credentials => request(messagesUrl, {
      method: 'POST', redirect: 'error', signal,
      headers: { authorization: 'Bearer ' + credentials.accessToken, 'content-type': 'application/json',
        'anthropic-version': '2023-06-01', 'anthropic-beta': 'oauth-2025-04-20' },
      body: JSON.stringify(input),
    })
    let credentials = await getCredentials()
    const secrets = [credentials.accessToken, credentials.refreshToken]
    let response = await send(credentials)
    if (response.status === 401) {
      await response.body?.cancel()
      credentials = await getCredentials(credentials.accessToken)
      secrets.push(credentials.accessToken, credentials.refreshToken)
      response = await send(credentials)
    }
    const type = input.stream === true ? 'text/event-stream' : 'application/json'
    if (!response.ok || !response.body || response.headers.get('content-type')?.split(';')[0] !== type) {
      await response.body?.cancel()
      throw upstreamError([400, 413, 429, 529].includes(response.status) ? response.status : 502)
    }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    await pipeline(Readable.fromWeb(response.body), source => redactCredentials(source, secrets), res, { signal })
  }
}
