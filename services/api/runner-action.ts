import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { AttentionItem, RunnerPolicy } from '@nexo/contracts'

type Action = NonNullable<AttentionItem['action']>
type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type ActionBinding = { tool: string; argsDigest: string; action: Action; policyId: string }
export type BoundPolicy = RunnerPolicy & Pick<ActionBinding, 'tool' | 'argsDigest'>

function canonical(value: Json): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value !== null && typeof value === 'object')
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'
  if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError('Argumento no canónico.')
  return JSON.stringify(value)
}

export function bindRunnerAction<Args extends Json>(
  tool: string, parse: (input: unknown) => Args, describe: (args: Args) => Action, input: unknown,
) {
  const args = parse(input)
  const argsDigest = createHash('sha256').update(canonical(args)).digest('hex')
  const action = describe(args)
  const risks = [...new Set(action.risks)].sort()
  const policyId = createHash('sha256').update(JSON.stringify([tool, argsDigest, action.verb, action.target, risks])).digest('hex')
  return { args, binding: { tool, argsDigest, action: { ...action, risks }, policyId } satisfies ActionBinding }
}

export function matchesRunnerPolicy(binding: ActionBinding, policy: BoundPolicy | undefined) {
  return policy?.id === binding.policyId && policy.tool === binding.tool && policy.argsDigest === binding.argsDigest
}

const scriptedSend = z.object({ body: z.string().max(12_000) }).strict()
export const bindScriptedSend = (input: unknown) => bindRunnerAction('scripted_send', value => scriptedSend.parse(value),
  () => ({ verb: 'send', target: 'ana@example.org', summary: 'Enviar un correo a Ana', risks: ['send'] }), input)
