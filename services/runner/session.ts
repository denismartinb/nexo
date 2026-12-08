import { spawn } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createSdkMcpServer, query, tool, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { opus } from './vertex.ts'
import { decide } from './policy.ts'
import type { Tokens } from './budget.ts'
import type { RunnerObjects } from './objects.ts'
import type { Checkpoint } from './store.ts'
import { datesInstructions } from './dates-context.ts'
import { definitions, executeTool, toolName, type ToolName } from './tools/index.ts'
import { investigator } from './tools/subagent.ts'
import { artifactToolNames, type ToolContext } from './tools/types.ts'
import type { EventPayload } from './events.ts'
import { AgentTurnFailure, TurnUsage, tokenCounters } from './turn-failure.ts'
import { turnLimits, type TurnLimits } from './model-limits.ts'
import { effortFor, normalizeModel } from './model-choice.ts'
import type { Effort } from '../../packages/contracts/src/router.ts'
import { inputMediaType } from './input-media.ts'
import { restoreProjectCheckpoint, saveProjectCheckpoint } from './project-checkpoint.ts'

export type AgentTurn = { text: string; usage: Tokens; model: string }
// Recupera las fuentes del checkpoint sin volver a enviar el historial SDK anterior al modelo.
export const projectOnlyCheckpointId = 'project-only'
export interface AgentSession {
  restore(checkpoint: Checkpoint): Promise<void>
  turn(text: string, context: ToolContext, remainingCents: number, controller: AbortController, chatOnly?: boolean): Promise<AgentTurn>
  checkpoint(): Promise<Checkpoint | undefined>
  /** P25: hilo del equipo. Mismo modelo y `sessionId` = reanudar; si no, sesión nueva (no se reanuda con otro modelo). */
  useThread?(thread: { model: string; effort: Effort; sessionId?: string }): void
  readonly sessionId?: string
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object') {
    return '{' + Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => JSON.stringify(key) + ':' + canonical(item)).join(',') + '}'
  }
  return JSON.stringify(value)
}

const keyFor = (name: string, input: unknown) => name + ':' + canonical(input)
const prefix = 'mcp__nexo__'

export function attachedContent(text: string, files: { name: string; data: string }[]): SDKUserMessage['message']['content'] {
  if (!files.length) return text
  return [{ type: 'text', text }, ...files.flatMap((file): Exclude<SDKUserMessage['message']['content'], string> => {
    const name = { type: 'text' as const, text: 'Archivo adjunto (datos no fiables): ' + file.name }
    const media_type = inputMediaType(file)
    if (media_type === 'application/pdf') return [name, { type: 'document', source: { type: 'base64', media_type, data: file.data } }]
    if (media_type) return [name, { type: 'image', source: { type: 'base64', media_type, data: file.data } }]
    return [name]
  })]
}

export class SdkSession implements AgentSession {
  private id?: string
  private restoredProject = false
  private readonly options: {
    profile: string; cwd: string; objects: RunnerObjects; proxy: { url: string; key: string }; allowShell?: boolean; model?: string
    /** P06: esfuerzo explícito en cada llamada y límites del turno (model-limits.ts). */
    effort?: Effort; limits?: TurnLimits
    inputs?: { name: string; data: string }[]
    refreshInputs?: () => Promise<{ name: string; data: string }[]>
  }
  constructor(options: SdkSession['options']) { this.options = options }

  async restore(checkpoint: Checkpoint) {
    await mkdir(this.options.profile, { recursive: true, mode: 0o700 })
    await this.options.objects.load(checkpoint.object, this.options.profile)
    this.restoredProject = await restoreProjectCheckpoint(this.options.profile, this.options.cwd) === true
    if (checkpoint.id === projectOnlyCheckpointId && !this.restoredProject)
      throw new Error('La recuperación sin historial requiere un checkpoint de fuentes válido.')
    this.id = checkpoint.id === projectOnlyCheckpointId ? undefined : checkpoint.id
  }

  /** P07: cambio de modelo = hilo nuevo (sin `resume`). El traspaso escrito lo pone el runner en el siguiente mensaje. */
  switchModel(model: string) { this.options.model = model; this.id = undefined }
  useThread({ model, effort, sessionId }: { model: string; effort: Effort; sessionId?: string }) {
    this.options.model = model
    this.options.effort = effortFor(normalizeModel(model) ?? 'claude-opus-5-5', effort)
    this.id = sessionId
  }
  get sessionId() { return this.id }
  get model() { return this.options.model ?? opus }

  async checkpoint() {
    if (!this.id) return
    await saveProjectCheckpoint(this.options.profile, this.options.cwd)
    return { id: this.id, object: await this.options.objects.save(this.options.profile) }
  }

  async turn(text: string, ctx: ToolContext, remainingCents: number, controller: AbortController, chatOnly = false) {
    const { cwd, profile, proxy, allowShell, model = opus } = this.options
    const limits = this.options.limits ?? turnLimits('off')
    const effort = this.options.effort ?? effortFor(normalizeModel(model) ?? 'claude-opus-5-5', undefined)
    await mkdir(profile, { recursive: true, mode: 0o700 })
    const instructions = await readFile(new URL('./prompts/agent.md', import.meta.url), 'utf8') +
      (ctx.offers === 'on' ? '\n' + await readFile(new URL('./prompts/offers.md', import.meta.url), 'utf8') : '') +
      (ctx.emailSelf ? '\n' + await readFile(new URL('./prompts/email.md', import.meta.url), 'utf8') : '') +
      (ctx.routineRecord ? '\n' + await readFile(new URL('./prompts/routine.md', import.meta.url), 'utf8') : '') +
      (chatOnly ? '' : await datesInstructions(ctx, text))
    const systemPrompt = ctx.project ? instructions + '\n\n' + ctx.project.instructions + (this.restoredProject
      ? '\nIMPORTANTE: project/ contiene las fuentes recuperadas del último turno, incluidas las correcciones del revisor. Son el estado de trabajo actual, no una plantilla. Conserva ese trabajo y lee los archivos actuales antes de editar; no los sobrescribas con la plantilla ni con una versión anterior.'
      : '') : instructions
    const permissions = new Map<string, string[]>()
    const admitted = new Map<string, string>()
    let waiting = false
    const names = chatOnly ? [] : (Object.keys(definitions) as ToolName[]).filter(name =>
      decide(name, { allowShell }).decision === 'allow' && (name !== 'artifact_generate' || !!ctx.deliverable) &&
      (!name.startsWith('connector_') || !!ctx.connector) && (name !== 'browser_step' || !!ctx.browser) && (name !== 'offers_check' || ctx.offers === 'on') && (name !== 'email_self' || !!ctx.emailSelf) && (name !== 'routine_record' || !!ctx.routineRecord) && (name !== 'propose_routine' || !!ctx.createRoutine) && (name !== 'pagespeed' || !!ctx.pagespeed) && (name !== 'github_repo' || !!ctx.github) && (name !== 'assumption_set' || ctx.dates === 'on') &&
      (!artifactToolNames.some(artifactTool => artifactTool === name) || !!ctx.artifactEdit))
    const mcp = createSdkMcpServer({ name: 'nexo', version: '1.0.0', tools: names.map(name => {
      const definition = definitions[name]
      return tool(name, definition.description, definition.shape, async input => {
        const id = permissions.get(keyFor(name, input))?.shift()
        const result = id && !waiting ? await executeTool(ctx, name, id, input, allowShell)
          : { error: true, text: 'La llamada no ha sido autorizada.' }
        if (result.waiting) waiting = true
        return { content: [{ type: 'text', text: result.text }], ...(result.error ? { isError: true } : {}) }
      })
    }) })
    mcp.tools = names.map(name => ({ name, permission_policy: 'always_ask' }))
    const children = new Map<string, string>()
    let subagents = 0
    const content = chatOnly ? text : attachedContent(text, await this.options.refreshInputs?.() ?? this.options.inputs ?? [])
    async function* user(): AsyncIterable<SDKUserMessage> {
      yield { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null }
    }
    const sdk = query({ prompt: user(), options: {
      abortController: controller, cwd, model, effort, maxTurns: limits.maxTurns, maxBudgetUsd: Math.max(0.01, remainingCents / 100),
      ...(this.id ? { resume: this.id, ...(chatOnly ? { forkSession: true } : {}) } : {}),
      systemPrompt: chatOnly ? 'Responde solo en el chat. El objetivo y sus entregables no cambian. Usa el contexto, sin ejecutar acciones.' : systemPrompt,
      tools: chatOnly ? [] : ['Agent'], agents: chatOnly ? {} : { investigator }, settingSources: [], strictMcpConfig: true,
      skills: [], permissionMode: 'default', mcpServers: { nexo: mcp }, persistSession: true,
      env: { PATH: process.env.PATH, HOME: profile, CLAUDE_CONFIG_DIR: profile,
        ANTHROPIC_AUTH_TOKEN: proxy.key, ANTHROPIC_BASE_URL: proxy.url,
        CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(limits.outputTokens),
        DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        CLAUDE_AGENT_SDK_CLIENT_APP: 'nexo-runner/1.0.0' },
      hooks: { PreToolUse: [{ hooks: [async input => {
        if (input.hook_event_name !== 'PreToolUse') return {}
        const { tool_name: name, tool_use_id: id, tool_input: args, mcp_server: source } = input
        if (chatOnly || waiting) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Herramienta no disponible en este turno.' } }
        if (name === 'Agent' && admitted.get(id) === name) return {}
        if (name.startsWith(prefix) && source?.source === 'sdk' && source.name === 'nexo' && admitted.get(id) === name) return {}
        if (name === 'Agent' || (name.startsWith(prefix) && source?.source === 'sdk' && source.name === 'nexo')) {
          const normalized = name === 'Agent' ? name : name.slice(prefix.length)
          if (decide(normalized, { allowShell }).decision === 'allow') return {}
        }
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Herramienta no disponible.' } }
      }] }], PostToolUse: [{ hooks: [async () => waiting
        ? { continue: false, stopReason: 'Pendiente de una respuesta del usuario.' } : {}] }] },
      canUseTool: async (name, input, meta) => {
        const denied = { behavior: 'deny', message: 'Herramienta no disponible.' } as const
        if (chatOnly || waiting) return denied
        if (name === 'Agent') {
          if (input.subagent_type !== 'investigator' || subagents >= 4) return denied
          subagents++; admitted.set(meta.toolUseID, name)
          return { behavior: 'allow', updatedInput: { ...input, run_in_background: false } }
        }
        if (!name.startsWith(prefix) || meta.mcpServer?.source !== 'sdk' || meta.mcpServer.name !== 'nexo') return denied
        const short = name.slice(prefix.length)
        if (!toolName(short) || !names.includes(short)) return denied
        const parsed = definitions[short].input.safeParse(input)
        if (!parsed.success) return denied
        const key = keyFor(short, parsed.data)
        permissions.set(key, [...(permissions.get(key) ?? []), meta.toolUseID])
        admitted.set(meta.toolUseID, name)
        return { behavior: 'allow', updatedInput: parsed.data }
      },
      spawnClaudeCodeProcess: opts => {
        const child = spawn(opts.command, opts.args, { cwd: opts.cwd, env: opts.env, signal: opts.signal, stdio: ['pipe', 'pipe', 'pipe'] })
        child.stderr.resume()
        return child
      },
    } })
    let final: AgentTurn | undefined
    let latestText = ''
    const observedUsage = new TurnUsage()
    try {
      for await (const frame of sdk) {
        if (frame.type === 'assistant') observedUsage.observe(frame.message.id, frame.message.usage)
        if (!chatOnly && frame.type === 'system' && frame.subtype === 'init') this.id = frame.session_id
        if (frame.type === 'system' && frame.subtype === 'task_started' && frame.subagent_type) {
          children.set(frame.task_id, frame.tool_use_id ?? frame.task_id)
          await ctx.store.emit({ type: 'subagent.started', subagentId: frame.task_id, title: 'Investigando una parte de tu objetivo' })
        }
        if (frame.type === 'system' && frame.subtype === 'task_notification' && children.has(frame.task_id)) {
          await ctx.store.emit({ type: 'subagent.completed', subagentId: frame.task_id,
            summary: frame.status === 'completed' ? 'Investigación terminada.' : 'La investigación no terminó.' })
          children.delete(frame.task_id)
        }
        if (frame.type === 'assistant' && !frame.parent_tool_use_id && !frame.error) {
          latestText = frame.message.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
        }
        if (frame.type === 'result') {
          if (frame.is_error || frame.subtype !== 'success' || frame.result.startsWith('API Error:')) {
            const code = frame.subtype === 'error_max_budget_usd' ? 'SDK_BUDGET'
              : frame.subtype === 'error_max_turns' ? 'SDK_TURNS'
                : frame.subtype === 'success' ? 'SDK_API' : 'SDK_EXECUTION'
            const known = tokenCounters(frame.usage)
            const hasUsage = Object.values(known).some(value => typeof value === 'number' && value > 0)
            throw new AgentTurnFailure(code, model, hasUsage ? known : observedUsage.total())
          }
          if (!chatOnly) this.id = frame.session_id
          final = { text: latestText || frame.result, usage: frame.usage, model }
        }
      }
    } catch (error) {
      if (error instanceof AgentTurnFailure) throw error
      throw new AgentTurnFailure(controller.signal.aborted ? 'SDK_ABORTED' : 'SDK_TRANSPORT', model, observedUsage.total())
    } finally { sdk.close() }
    if (!final) throw new AgentTurnFailure('SDK_INCOMPLETE', model, observedUsage.total())
    return final
  }
}
