import type { AttentionItem } from '@nexo/contracts'
import type { signRunnerApproval } from './approval-signature.ts'

export type RunnerAction =
  | { kind: 'connector'; tool: string; input: Record<string, unknown> }
  | { kind: 'browser'; id: string; revision: number; target: string; label: string; fields: { name: string; value: string }[] }

export type RunnerApproval = {
  action: string
  expiresAt: number
  state: 'pending' | 'executing' | 'done' | 'uncertain' | 'rejected'
  proof?: ReturnType<typeof signRunnerApproval>
  choice?: 'approve' | 'reject'
  result?: string
}

export type RunnerApprovalPreview = Pick<AttentionItem, 'title' | 'action' | 'preview'>
