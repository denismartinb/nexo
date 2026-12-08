import { callMeta } from '../model-calls.ts'
import { z } from 'zod'
import { missionDisplays, missionTemplates, parseOutput } from '@nexo/contracts'
import { HANDOFF_MAX, MODELS, type ModelId } from '../../../packages/contracts/src/router.ts'
import { fichaAssumption, fichaProposal, fichaSectionUpdate } from '../../../packages/contracts/src/ficha.ts'

export const segment = z.string().regex(/^[a-zA-Z0-9_.:-]{1,256}$/).refine(value => value !== '.' && value !== '..')
const short = z.string().min(1).max(240)
const text = z.string().max(65_000)
const link = z.string().max(2048)
const risk = z.enum(['money', 'send', 'publish', 'delete', 'credentials', 'personal_data'])
const sources = z.array(z.object({ title: short, url: link })).max(40)
const planStep = z.strictObject({ id: segment, title: short, state: z.enum(['pending', 'active', 'done', 'skipped', 'waiting_user', 'failed']),
  sub: short.optional(), detail: z.string().max(4000).optional(), order: z.number().int().nonnegative().max(30).optional(), attentionId: segment.optional() })
const artifact = z.object({
  id: segment, kind: z.enum(['document', 'table', 'chart', 'web', 'slides', 'file']),
  title: short, version: z.number().int().positive(), href: link, previewHref: link.optional(), publicUrl: link.optional(),
})
const attention = z.object({
  stepId: segment.optional(),
  id: segment, missionId: segment, kind: z.enum(['approval', 'decision', 'blocker']), title: short,
  action: z.object({ verb: short, target: short, summary: z.string().max(2000), risks: z.array(risk).max(6) }).optional(),
  preview: z.discriminatedUnion('type', [
    z.object({ type: z.literal('text'), content: text, editable: z.boolean() }),
    z.object({ type: z.literal('image'), href: link }),
    z.object({ type: z.literal('diff'), before: text, after: text }),
    z.object({ type: z.literal('link'), url: link, label: short }),
  ]).optional(),
  options: z.array(z.object({ id: segment, label: short, style: z.enum(['primary', 'secondary', 'danger']) })).min(1).max(8),
  state: z.literal('open'), createdAt: z.number().int().nonnegative(),
})
const event = <const T extends string, S extends z.ZodRawShape>(type: T, fields: S) =>
  z.object({ type: z.literal(type), parentId: segment.optional(), ...fields }).strict()

// P25: manifiesto de hilos. Modelos de la tabla única; el traspaso se recorta (dato del usuario, caduca con la misión).
const teamPhase = z.strictObject({
  id: segment, title: short, kinds: z.array(z.enum(['route', 'plan', 'research', 'browse', 'measure', 'extract', 'analyze', 'code', 'design', 'write', 'verify', 'second_opinion', 'monitor'])).min(1).max(12),
  model: z.enum(Object.keys(MODELS) as [ModelId, ...ModelId[]]), effort: z.enum(['low', 'medium', 'high', 'xhigh']), why: z.string().max(600),
  attempt: z.number().int().min(0).max(6), state: z.enum(['pending', 'running', 'done', 'failed']), sessionId: segment.optional(),
  costCents: z.number().nonnegative().max(1_000_000), handoff: z.string().max(HANDOFF_MAX).optional(),
})
export const teamManifestInput = z.strictObject({ version: z.literal(1), phases: z.array(teamPhase).min(1).max(12),
  current: z.number().int().min(0).max(11), estCents: z.number().nonnegative().max(1_000_000) })
  .refine(team => team.current < team.phases.length, 'Fase actual fuera del manifiesto.')

const runnerEvent = z.discriminatedUnion('type', [
  event('mission.started', {}), event('mission.resumed', {}),
  event('mission.milestone', { milestone: z.strictObject({ id: segment, text: short.trim(), tone: z.enum(['ok', 'bad', 'info']) }) }),
  event('mission.waiting', { wait: z.strictObject({ id: segment, reason: z.string().trim().min(1).max(80), nextCheckAt: z.number().int().positive() }) }),
  event('status.changed', { phrase: z.string().min(1).max(80) }),
  event('plan.updated', { steps: z.array(planStep).max(40), status: z.enum(['proposed', 'running', 'done']).optional() }),
  event('ficha.proposed', { proposal: fichaProposal }), event('section.updated', { section: fichaSectionUpdate }),
  event('ficha.assumption', { assumption: fichaAssumption }),
  event('mission.display', { display: z.enum(missionDisplays), template: z.enum(missionTemplates).optional(),
    estimatedSeconds: z.number().int().min(0).max(2_592_000).optional() }),
  event('line.updated', { line: z.strictObject({
    phrase: z.string().trim().min(1).max(120), summary: short.optional(), done: z.boolean(),
    steps: z.array(z.strictObject({ title: short, sub: short.optional() })).max(4),
  }) }),
  event('thread.item', { item: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('suggestions'), id: segment, items: z.array(z.strictObject({
      label: z.string().trim().min(1).max(60), prompt: z.string().trim().min(1).max(1000),
    })).min(1).max(3) }),
    z.strictObject({ kind: z.literal('routine_card'), id: segment, routineId: z.uuid() }),
    z.strictObject({ kind: z.literal('output'), id: segment, at: z.number().int().nonnegative(), component: short, props: z.record(z.string(), z.unknown()) }),
  ]).transform((item, ctx) => {
    if (item.kind !== 'output') return item
    const { kind, id, at, component, props } = item
    try { return { ...parseOutput({ component, props }), kind, id, at } }
    catch {
      ctx.addIssue({ code: 'custom', message: 'La tarjeta no está disponible.' })
      return z.NEVER
    }
  }) }),
  event('message.delta', { messageId: segment, text }),
  event('message.completed', { messageId: segment, role: z.literal('assistant'), text, sources: sources.optional() }),
  event('tool.started', { toolUseId: segment, tool: short, summary: short }),
  event('tool.completed', { toolUseId: segment, tool: short, ok: z.boolean(), summary: z.string().max(2000) }),
  event('browser.frame', { href: link, url: link, title: short, mode: z.enum(['agent', 'user']) }),
  event('artifact.created', { artifact }), event('artifact.updated', { artifact }),
  event('attention.requested', { item: attention }),
  event('subagent.started', { subagentId: segment, title: short }),
  event('subagent.completed', { subagentId: segment, summary: short }),
  event('memory.written', { memoryId: segment, text }),
  event('mission.completed', { summary: text, artifactIds: z.array(segment).max(100) }),
  event('mission.failed', { message: short, retryable: z.boolean() }),
  event('team.updated', { team: teamManifestInput }),
])

export const checkpointInput = z.object({
  checkpointId: segment,
  sessionRef: z.string().min(1).max(2048).optional(),
  delivered: z.array(segment).max(100).optional(),
  events: z.array(runnerEvent).max(50).optional(),
  interrupted: z.literal(true).optional(),
}).strict()

const tokens = z.number().int().min(0).max(10_000_000)
export const turnInput = z.object({
  turnId: segment, inputTokens: tokens, outputTokens: tokens, cachedTokens: tokens, cacheCreationTokens: tokens.optional(),
  call: callMeta.optional(),
}).strict()
