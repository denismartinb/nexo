import type { AttentionItem } from '@nexo/contracts'
import type { Mission } from '../mission-types'

// These capabilities cannot send, pay, publish or delete external content.
const preparation = new Set(['research', 'draft', 'review', 'expand', 'authorize', 'workspace', 'project-preview'])

type ConnectorApproval = NonNullable<Mission['decisions'][number]['connectorApproval']>

function connectorDetails(action: AttentionItem['action'] | ConnectorApproval['action'], preview: AttentionItem['preview']) {
  if (typeof action?.verb !== 'string' || !/^[a-z][\w-]*\.[a-z][\w-]*$/.test(action.verb) ||
    typeof action.target !== 'string' || !action.target.trim() ||
    typeof action.summary !== 'string' || !action.summary.trim() || preview?.type !== 'text' ||
    preview.editable !== false || typeof preview.content !== 'string') return
  try {
    const args: unknown = JSON.parse(preview.content)
    if (!args || typeof args !== 'object' || Array.isArray(args)) return
    if (!Object.values(args).every(value => typeof value === 'string' ||
      Array.isArray(value) && value.every(entry => typeof entry === 'string'))) return
    return { action, preview }
  } catch { return undefined }
}

export const isConnectorAttention = (item: AttentionItem) =>
  item.kind === 'approval' && (typeof item.action?.verb === 'string' && item.action.verb.includes('.') ||
    item.id.startsWith('effect-') && item.action?.verb !== 'submit')

export function canApproveConnectorAttention(item: AttentionItem) {
  return isConnectorAttention(item) && item.state === 'open' && !!connectorDetails(item.action, item.preview) &&
    item.options.some(option => option.id === 'approve') && item.options.some(option => option.id === 'reject')
}

export function edgeReservation(item: AttentionItem) {
  if (item.kind !== 'approval' || item.state !== 'open' || !/^effect-[a-f0-9]{64}$/.test(item.id) || item.action?.verb !== 'submit' ||
    !/^(?:reservar|confirmar (?:la )?reserva|book now|confirm booking)$/i.test(item.action.summary.trim()) ||
    item.preview?.type !== 'text' || item.preview.editable !== false ||
    !item.options.some(option => option.id === 'approve' && option.style === 'primary')) return
  try {
    const preview = JSON.parse(item.preview.content)
    const target = new URL(item.action.target)
    if (target.protocol !== 'https:' || target.username || target.password ||
      preview.destino !== item.action.target || preview.acción !== item.action.summary ||
      !Array.isArray(preview.campos) || !preview.campos.every((field: { name?: unknown; value?: unknown } | null) =>
        typeof field?.name === 'string' && typeof field.value === 'string')) return
    return { target: item.action.target, action: item.action.summary, fields: preview.campos as { name: string; value: string }[] }
  } catch { return undefined }
}

export function approvalDetails(mission: Mission, decision: Mission['decisions'][number]) {
  const node = mission.plan.find(plan => plan.version === decision.version)?.nodes.find(node => node.id === decision.stepId)
  const described = !!node?.title.trim() && !!node.instruction.trim()
  const internal = described && preparation.has(node?.tool ?? '')
  const routine = described && node?.tool === 'routine.create'
  const release = described && node?.tool === 'project-release' && !!decision.projectSha256 &&
    decision.projectSha256 === mission.projectPreview?.sha256 && !!mission.projectBuild?.digest && mission.projectBuild.digest === mission.projectPreview?.digest
  const isConnector = node?.tool === 'connector' || !!decision.connectorApproval
  const connector = connectorDetails(decision.connectorApproval?.action, decision.connectorApproval?.preview)
  const canResolveConnector = node?.tool === 'connector' && !!connector && mission.state === 'waiting' && !decision.choice && !mission.readOnly &&
    mission.steps[decision.stepId]?.state === 'waiting' && decision.version === mission.plan.at(-1)?.version && decision.expiresAt > Date.now()
  return { node, internal, release, routine, isConnector, connector, canApprove: isConnector ? canResolveConnector : !!(internal || release || routine) }
}
