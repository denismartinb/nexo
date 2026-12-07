import type { Mission } from '../mission-types'

// These capabilities cannot send, pay, publish or delete external content.
const preparation = new Set(['research', 'draft', 'review', 'expand', 'authorize', 'workspace', 'project-preview'])

export function approvalDetails(mission: Mission, decision: Mission['decisions'][number]) {
  const node = mission.plan.find(plan => plan.version === decision.version)?.nodes.find(node => node.id === decision.stepId)
  const described = !!node?.title.trim() && !!node.instruction.trim()
  const internal = described && preparation.has(node?.tool ?? '')
  const routine = described && node?.tool === 'routine.create'
  const release = described && node?.tool === 'project-release' && !!decision.projectSha256 &&
    decision.projectSha256 === mission.projectPreview?.sha256 && !!mission.projectBuild?.digest && mission.projectBuild.digest === mission.projectPreview?.digest
  return { node, internal, release, routine, canApprove: !!(internal || release || routine) }
}
