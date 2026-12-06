import type { Mission } from './mission.ts'

const preparation = new Set(['research', 'draft', 'review', 'expand', 'authorize', 'workspace', 'project-preview'])
export function notificationApproval(mission: Mission, stepId: string, version: number) {
  const node = mission.plan.find(plan => plan.version === version)?.nodes.find(item => item.id === stepId)
  return node?.title.trim() && node.instruction.trim() && preparation.has(node.tool) ? node : undefined
}
