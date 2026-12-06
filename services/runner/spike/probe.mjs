import { spawn } from 'node:child_process'
import { mkdir, cp, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { vertexProxy } from './vertex-proxy.mjs'
import { query, tool, createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk'
import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'
import { VertexSearch } from '../search.ts'

const base = resolve(process.env.SPIKE_ROOT ?? '.spike', 'run-' + randomUUID())
const cwd = base + '/work'
await mkdir(cwd, { recursive: true })
const proxy = await vertexProxy()
const raw = process.env.GCP_DEV19_SA_KEY
const credentials = raw ? JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString()) : undefined
const search = new VertexSearch('mov-dev19', new GoogleAuth({ credentials, scopes: ['https://www.googleapis.com/auth/cloud-platform'] }))
const values = ['alpha-', 'beta-', 'gamma-'].map(prefix => prefix + randomUUID().slice(0, 12))
const denied = 'denied-' + randomUUID().slice(0, 12)
const report = { sdk: '0.3.337', model: 'claude-opus-5-5', executions: [], permissions: [], results: [], tools: [], searches: [], requests: proxy.requests }
let inject, releaseInput, child, sessionId
let profile = base + '/first'
const timers = []
const injection = new Promise(resolve => { inject = resolve })
const inputOpen = new Promise(resolve => { releaseInput = resolve })
const message = text => ({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null })

function server() {
  const config = createSdkMcpServer({ name: 'nexo', version: '0.0.1', tools: [
    tool('echo', 'Return the text exactly, without side effects.', { text: z.string() }, async ({ text }) => {
      report.executions.push(text)
      console.log('echo executed', text)
      if (text === values[0]) inject()
      return { content: [{ type: 'text', text }] }
    }),
    tool('web_search', 'Search the live web with Google Search on Vertex. Return sourced excerpts and URLs.', { query: z.string() }, async ({ query }) => {
      assert(report.searches.length === 0, 'Only one search is allowed in this probe')
      const result = await search.search({ query })
      report.searches.push(result)
      return { content: [{ type: 'text', text: JSON.stringify(result) }] }
    }),
  ] })
  config.tools = ['echo', 'web_search'].map(name => ({ name, permission_policy: 'always_ask' }))
  return config
}

function options(extra = {}) {
  const abortController = new AbortController()
  const timer = setTimeout(() => abortController.abort(), 120_000)
  timer.unref(); timers.push(timer)
  return {
    abortController,
    cwd, model: 'claude-opus-5-5', maxTurns: 8, maxBudgetUsd: 1.5,
    systemPrompt: 'Follow the user precisely. Use only the requested tools. Never perform external writes. Be concise.',
    tools: [], settingSources: [], strictMcpConfig: true, skills: [], permissionMode: 'default', mcpServers: { nexo: server() },
    env: { PATH: process.env.PATH, HOME: profile, CLAUDE_CONFIG_DIR: profile + '/.claude',
      ANTHROPIC_AUTH_TOKEN: proxy.key, ANTHROPIC_BASE_URL: proxy.url,
      DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      CLAUDE_AGENT_SDK_CLIENT_APP: 'nexo-f1-spike/0.0.1' },
    canUseTool: async (name, input, context) => {
      const entry = { name, text: input.text, id: context.toolUseID, agentID: context.agentID, source: context.mcpServer?.source, at: Date.now() }
      report.permissions.push(entry)
      if (name === 'Agent' || name === 'WebSearch') return { behavior: 'allow', updatedInput: input }
      if (context.mcpServer?.source !== 'sdk' || context.mcpServer?.name !== 'nexo') return { behavior: 'deny', message: 'Unknown tool source' }
      if (input.text === denied) { entry.decision = 'deny'; return { behavior: 'deny', message: 'Intentional denial. Continue with the next requested echo.' } }
      if (input.text === values[0]) { entry.decision = 'wait'; await delay(800); entry.waitMs = Date.now() - entry.at }
      else entry.decision = 'allow'
      return { behavior: 'allow', updatedInput: input }
    },
    spawnClaudeCodeProcess: opts => {
      for (const name of ['GCP_DEV19_SA_KEY', 'GCP_DEVIN_DEPS_SA_KEY', 'GCP_MONITORING_SA_KEY_B64', 'GOOGLE_APPLICATION_CREDENTIALS', 'GITHUB_TOKEN']) {
        assert(!opts.env[name], 'Parent credential must not reach SDK child: ' + name)
      }
      child = spawn(opts.command, opts.args, { cwd: opts.cwd, env: opts.env, signal: opts.signal, stdio: ['pipe', 'pipe', 'pipe'] })
      child.stderr.on('data', chunk => console.log('sdk stderr:', String(chunk).replaceAll(proxy.key, '[local identity]').slice(0, 1200)))
      return child
    },
    ...extra,
  }
}

function observe(msg) {
  if (msg.type === 'system' && msg.subtype === 'init') { sessionId = msg.session_id; console.log('Session initialized', sessionId) }
  if (msg.type === 'assistant') for (const block of msg.message.content) if (block.type === 'tool_use') {
    report.tools.push({ name: block.name, parent: msg.parent_tool_use_id, id: block.id })
  }
  if (msg.type === 'result') {
    report.results.push({ subtype: msg.subtype, text: msg.result, usage: msg.usage, modelUsage: msg.modelUsage, cost: msg.total_cost_usd })
    console.log('Turn result', msg.subtype, msg.result?.slice(0, 1000), JSON.stringify(msg.usage))
    if (msg.is_error || msg.result?.startsWith('API Error:')) throw Error(msg.result ?? 'SDK error result')
  }
}

try {
  // The input stays open: the second user message arrives while the first turn
  // is executing an MCP call. Then the idle CLI is killed, not merely exited.
  async function* input() {
    yield message(`First call mcp__nexo__echo with text "${denied}" (it will be denied). Then call it with "${values[0]}". Wait for my next message.`)
    await injection
    console.log('Injecting user correction during the active tool turn')
    yield message(`Correction: now call mcp__nexo__echo with text "${values[1]}". Remember both successful echo values.`)
    await inputOpen
  }
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 180_000)
  const first = query({ prompt: input(), options: options({ abortController: controller }) })
  let killed = false
  try {
    for await (const msg of first) {
      observe(msg)
      if (msg.type === 'result' && report.executions.includes(values[1])) {
        await cp(profile, base + '/restored', { recursive: true })
        const exit = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })))
        child.kill('SIGKILL')
        report.killed = await exit
        killed = true
        releaseInput()
        break
      }
    }
  } catch (error) { if (!killed) throw error }
  finally { clearTimeout(timeout); releaseInput() }
  assert(killed, 'The process must be killed after the injected correction finishes')
  assert(!report.executions.includes(denied), 'Denied echo must not execute')
  assert(report.permissions.some(item => item.decision === 'wait' && item.waitMs >= 750), 'Async wait must hold execution')

  profile = base + '/restored'
  const resumed = query({ prompt: 'Without calling any tool, what exact two values did the successful echo calls return earlier? Return both verbatim.', options: options({ resume: sessionId }) })
  for await (const msg of resumed) observe(msg)
  const recall = report.results.at(-1).text ?? ''
  assert(values.slice(0, 2).every(value => recall.includes(value)), 'Resume from copied checkpoint must recall both random values')
  assert(values.slice(0, 2).every(value => report.executions.filter(item => item === value).length === 1), 'Resume must not repeat finished effects')
  report.historyRestored = true

  const delegated = query({ prompt: `Use Agent with subagent_type investigator. Ask that subagent to call mcp__nexo__echo with text "${values[2]}" and return the result. Do not perform the echo yourself.`, options: options({
    resume: sessionId, tools: ['Agent'],
    agents: { investigator: { description: 'Verifies a value using echo.', prompt: 'Call mcp__nexo__echo exactly with the requested value and return its result.', tools: ['mcp__nexo__echo'], model: 'inherit' } },
  }) })
  for await (const msg of delegated) observe(msg)
  assert(report.tools.some(item => item.name === 'Agent'), 'Native subagent tool must be called')
  assert(report.executions.includes(values[2]), 'Subagent must execute the registered MCP tool')
  report.subagent = true

  const searched = query({ prompt: 'Use mcp__nexo__web_search exactly once to find the official Anthropic Agent SDK TypeScript documentation. Return a source URL from the actual result.', options: options({ resume: sessionId }) })
  for await (const msg of searched) observe(msg)
  assert(report.searches.length === 1 && report.searches[0].sources.length > 0, 'The loop must execute live grounded search')
  report.liveSearch = true

  // Optional: never enable a provider feature rejected by organization policy.
  // The normal web_search above uses Google's separately available grounding.
  if (process.env.SPIKE_NATIVE_SEARCH === '1') {
  try {
    const search = query({ prompt: 'Use WebSearch once to find the official Anthropic Agent SDK TypeScript documentation. Return the source URL, not a guess.', options: options({ resume: sessionId, tools: ['WebSearch'], maxTurns: 4 }) })
    for await (const msg of search) observe(msg)
    report.nativeSearch = { ...report.results.at(-1), verifiedProviderResult: proxy.requests.some(request => request.serverSearchResult) }
  } catch (error) { report.nativeSearchError = String(error).replaceAll(proxy.key, '[local identity]') }
  }
  report.tokenUsage = report.results.every(result => result.usage && result.usage.output_tokens > 0)
} catch (error) {
  report.error = String(error).replaceAll(proxy.key, '[local identity]')
  console.error(report.error)
  process.exitCode = 1
} finally {
  inject(); releaseInput()
  timers.forEach(clearTimeout)
  if (child && !child.killed && child.exitCode === null) child.kill('SIGTERM')
  proxy.close()
  await writeFile(base + '/report.json', JSON.stringify(report, null, 2))
  console.log('Report:', base + '/report.json')
}
