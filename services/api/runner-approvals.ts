import type { AttentionItem } from '@nexo/contracts'
import { z } from 'zod'
import type { RunnerApprovalChoice, signRunnerApproval } from './approval-signature.ts'
import { evaluateConnectorPolicy, findToolManifest } from './connectors/manifest.ts'
import { Problem } from './mission.ts'
import { bindRunnerAction } from './runner-action.ts'

const browserArgs = z.strictObject({
  target: z.string(), label: z.string(), fields: z.array(z.strictObject({ name: z.string(), value: z.string() })),
})

export function bindBrowserApproval(action: Extract<RunnerAction, { kind: 'browser' }>) {
  const { target, label, fields } = action
  return bindRunnerAction('browser.submit', input => browserArgs.parse(input), args =>
    ({ verb: 'submit', target: args.target, summary: args.label, risks: ['send', 'personal_data'] }), { target, label, fields })
}

export function matchesBrowserApproval(a: RunnerAction, b: RunnerAction) {
  return a.kind === 'browser' && b.kind === 'browser' && a.id === b.id &&
    bindBrowserApproval(a).binding.policyId === bindBrowserApproval(b).binding.policyId
}

export function bindConnectorApproval(toolName: string, input: unknown) {
  const manifest = findToolManifest(toolName)?.tool
  if (!manifest || manifest.risk === 'read') throw new Problem(403, 'Herramienta de conector no disponible.')
  const properties = manifest.inputSchema.properties as Record<string, { type: string; items?: { type: string } }>
  const required = new Set(manifest.inputSchema.required as string[])
  const shape = Object.fromEntries(Object.entries(properties).map(([key, property]) => {
    const field = property.type === 'string' ? z.string()
      : property.type === 'array' && property.items?.type === 'string' ? z.array(z.string()) : z.never()
    return [key, required.has(key) ? field : field.optional()]
  }))
  return bindRunnerAction('connector:' + manifest.name, value =>
    Object.fromEntries(Object.entries(z.strictObject(shape).parse(value)).filter(
      (entry): entry is [string, string | string[]] => entry[1] !== undefined)),
  args => {
    const evaluation = evaluateConnectorPolicy(manifest.name, args, { untrustedContent: true })
    return { verb: manifest.name, target: evaluation.provider, summary: evaluation.summary.slice(0, 240),
      risks: [evaluation.risk === 'delete' ? 'delete' : evaluation.risk === 'send' ? 'send' : 'personal_data'] }
  }, input)
}

export function bindExternalApproval(action: RunnerAction) {
  return action.kind === 'browser' ? bindBrowserApproval(action) : bindConnectorApproval(action.tool, action.input)
}

export type RunnerAction =
  | { kind: 'connector'; tool: string; input: Record<string, unknown> }
  | { kind: 'browser'; id: string; revision: number; target: string; label: string; fields: { name: string; value: string }[]; canApproveAll?: boolean }

export type RunnerApproval = {
  action: string
  expiresAt: number
  state: 'pending' | 'executing' | 'done' | 'uncertain' | 'rejected'
  proof?: ReturnType<typeof signRunnerApproval>
  choice?: RunnerApprovalChoice
  result?: string
}

export type RunnerApprovalPreview = Pick<AttentionItem, 'title' | 'preview'>
