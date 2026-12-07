import type { labels,risks,stepLabels } from './mission-utils'

export type MissionState = keyof typeof labels
export type StepState = keyof typeof stepLabels
export type Item = { id: string; goal: string; state: MissionState; pending: number; blocked?: boolean; createdAt?: number }
export type ModelChoice = { id: string; label: string; provider: 'claude' | 'vertex'; available: boolean; reason?: string }
export type ModelCatalog = { default: string; models: ModelChoice[] }
export type DesignRevision = {
  version: number; at: number; title: string; subtitle: string; action: string; background: string; titleSize: number
  frame?: { x: number; y: number; width: number; height: number }[]
  notes?: { x: number; y: number; text: string }[]
}
export type Node = { id: string; title: string; instruction: string; tool?: string; dependsOn: string[]; risks: (keyof typeof risks)[] }
export type Mission = Omit<Item, 'pending' | 'blocked'> & {
  runner?: true; readOnly?: true
  model?: string; browserUrl?: string; project?: 'web'; projectBuild?: { digest: string }
  design?: true; designVersion?: DesignRevision
  projectPreview?: { digest: string; sha256: string }
  activity?: { phase: 'planning' | 'steps' | 'verifying'; startedAt: number; heartbeatAt: number; stepIds: string[]; previews?: Record<string, string> }
  retrying?: { attempt: number; at: number; message: string }; result?: string
  block?: { kind: 'quota' | 'access' | 'recovery' | 'browser-login'; message: string }
  plan: { version: number; reason: string; nodes: Node[] }[]
  steps: Record<string, { state: StepState; output?: string; outputRef?: { sha256: string; bytes: number }; error?: string }>
  decisions: { id: string; stepId: string; version: number; choice?: string; expiresAt: number; projectSha256?: string; question?: string; actionSummary?: string; chatIndex?: number }[]
  chat: { role: 'user' | 'assistant'; text: string; outputRef?: { sha256: string; bytes: number } }[]
  events: { id: number; type?: string; detail?: string }[]
}
export type Starter = { label: string; goal: string; project?: Mission['project']; automation?: boolean }
