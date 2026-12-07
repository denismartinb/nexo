import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { test } from 'node:test'
import { createMessagesRelay } from './messages.mjs'

const messagesUrl = 'https://api.anthropic.com/v1/messages'
const tokenUrl = 'https://platform.claude.com/v1/oauth/token'
const now = 1_800_000_000_000
const initial = { accessToken: 'mock-original-access', refreshToken: 'mock-original-refresh',
  scopes: ['user:inference', 'user:profile'], expiresAt: now + 3_600_000 }
const accessToken = 'mock-rotated-access'
const refreshToken = 'mock-rotated-refresh'
const historicalUid = 'accounts.google.com:100000000000000000001'
const input = { model: 'claude-opus-5-5', max_tokens: 1024, stream: true, messages: [{ role: 'user', content: 'Hola' }],
  tools: [{ name: 'lookup', input_schema: { type: 'object', properties: { city: { type: 'string' } } } }] }
const toolStart = 'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_mock","name":"lookup","input":{}}}\n\n'
const toolDelta = 'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{}"}}\n\n'
const stream = (...chunks) => new Response(new ReadableStream({
  start(controller) { for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk)); controller.close() },
}), { headers: { 'content-type': 'text/event-stream', 'x-upstream-private': accessToken } })

async function profile(t, oauth = initial) {
  const root = await mkdtemp(join(tmpdir(), 'nexo-messages-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, '.claude'))
  const path = join(root, '.claude', '.credentials.json')
  await writeFile(path, JSON.stringify({ claudeAiOauth: oauth, unrelated: { retained: true } }), { mode: 0o600 })
  return { root, path }
}

function output() {
  let text = ''
  const res = new Writable({ write(chunk, _, done) { text += chunk.toString(); done() } })
  res.writeHead = (status, headers) => Object.assign(res, { status, headers })
  return { res, text: () => text }
}

test('el relay verifica el UID y transmite herramientas y SSE sin exponer las credenciales', async t => {
  const { root } = await profile(t)
  let requests = 0
  for (const ownerUid of ['', 'owner/path', 'a'.repeat(129), '.', '..']) {
    assert.throws(() => createMessagesRelay({ profile: root, ownerUid }), /Configuración del relay inválida/)
  }
  const relay = createMessagesRelay({ profile: root, ownerUid: historicalUid, now: () => now, request: async (url, options) => {
    requests++
    assert.equal(url, messagesUrl)
    assert.equal(options.redirect, 'error')
    assert.deepEqual(options.headers, { authorization: 'Bearer ' + initial.accessToken,
      'content-type': 'application/json', 'anthropic-version': '2023-06-01', 'anthropic-beta': 'oauth-2025-04-20' })
    assert.deepEqual(JSON.parse(options.body), input)
    return stream(toolStart, toolDelta, 'data: {"text":"mock-orig', 'inal-access"}\n\n')
  } })
  const { res, text } = output()
  const signal = new AbortController().signal
  await assert.rejects(relay('another-uid', () => assert.fail('leído sin autorización'), res, signal), { status: 403 })
  assert.equal(requests, 0)
  await relay(historicalUid, () => input, res, signal)
  assert.equal(res.status, 200)
  assert.equal(res.headers['Content-Type'], 'text/event-stream')
  assert.equal(res.headers['x-upstream-private'], undefined)
  assert.equal(text(), toolStart + toolDelta + 'data: {"text":"[REDACTED]"}\n\n')
})

test('renueva una sola vez para solicitudes concurrentes y conserva la rotación en el perfil', async t => {
  const { root, path } = await profile(t, { ...initial, expiresAt: now - 1 })
  let refreshes = 0
  let messages = 0
  const relay = createMessagesRelay({ profile: root, ownerUid: 'owner', now: () => now, request: async (url, options) => {
    if (url === tokenUrl) {
      refreshes++
      assert.equal(options.redirect, 'error')
      assert.equal(options.headers.authorization, undefined)
      assert.deepEqual(JSON.parse(options.body), { grant_type: 'refresh_token', refresh_token: initial.refreshToken,
        client_id: '9d1c250a-e61b-44d9-88ed-5944d1962f5e', scope: 'user:inference user:profile' })
      return Response.json({ access_token: accessToken, refresh_token: refreshToken, expires_in: 3600, scope: 'user:inference' })
    }
    assert.equal(url, messagesUrl)
    messages++
    assert.equal(options.headers.authorization, 'Bearer ' + accessToken)
    assert(!options.body.includes(refreshToken))
    return Response.json({ type: 'message', content: [{ type: 'text', text: 'Sí' }] })
  } })
  const invoke = async () => {
    const { res, text } = output()
    await relay('owner', () => ({ ...input, stream: false }), res, new AbortController().signal)
    assert.deepEqual(JSON.parse(text()), { type: 'message', content: [{ type: 'text', text: 'Sí' }] })
  }
  await Promise.all([invoke(), invoke()])
  assert.equal(refreshes, 1)
  assert.equal(messages, 2)
  assert.equal((await stat(path)).mode & 0o777, 0o600)
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { unrelated: { retained: true },
    claudeAiOauth: { accessToken, refreshToken, scopes: ['user:inference'], expiresAt: now + 3_600_000 } })
})

test('un 401 renueva una vez y los errores de Anthropic no exponen su cuerpo', async t => {
  const { root } = await profile(t)
  const seen = []
  const relay = createMessagesRelay({ profile: root, ownerUid: 'owner', now: () => now, request: async (url, options) => {
    seen.push(url)
    if (url === tokenUrl) return Response.json({ access_token: accessToken, expires_in: 3600 })
    return new Response(options.headers.authorization, { status: 401 })
  } })
  const { res, text } = output()
  await assert.rejects(relay('owner', () => input, res, new AbortController().signal),
    { status: 502, message: 'Anthropic no completó la solicitud.' })
  assert.deepEqual(seen, [messagesUrl, tokenUrl, messagesUrl])
  assert.equal(text(), '')
})
