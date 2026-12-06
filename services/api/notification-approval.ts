import { latest, type Decision, type Mission } from './mission.ts'

const preparation = new Set(['research', 'draft', 'review', 'expand', 'workspace', 'project-preview'])

export function notificationApproval(mission: Mission, decision: Decision, now: number): boolean {
  const plan = latest(mission)
  if (mission.state !== 'waiting' || decision.choice || decision.expiresAt <= now ||
    plan?.version !== decision.version || mission.steps[decision.stepId]?.state !== 'waiting') return false
  const node = plan.nodes.find(item => item.id === decision.stepId)
  return !!node && preparation.has(node.tool) && node.risks.every(risk => risk === 'personal_data')
}
