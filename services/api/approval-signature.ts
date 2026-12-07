import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Decision, Node } from './mission.ts'
import { connectorAction } from './connectors/mission-tools.ts'

function signature(key: string, owner: string, decision: Decision, node: Node, actor: string) {
  const binding = node.connector && connectorAction(node.connector)?.binding
  return createHmac('sha256', key).update(JSON.stringify(['nexo-approval-v1', owner, actor, decision.id,
    decision.version, decision.stepId, decision.choice, decision.projectSha256 ?? null,
    node.tool, node.title, node.instruction, node.dependsOn, node.risks,
    ...(binding ? [binding.tool, binding.argsDigest, decision.expiresAt] : [])])).digest()
}

export function signApproval(key: string, owner: string, decision: Decision, node: Node, actor: string) {
  return { actor, mac: signature(key, owner, decision, node, actor).toString('hex') }
}

export function verifyApproval(key: string, owner: string, decision: Decision, node: Node) {
  const proof = decision.proof
  return !!proof && proof.actor === owner && /^[a-f0-9]{64}$/.test(proof.mac) &&
    timingSafeEqual(signature(key, owner, decision, node, proof.actor), Buffer.from(proof.mac, 'hex'))
}

export type RunnerApprovalChoice = 'approve' | 'reject' | 'approve_all'

export function signRunnerApproval(key: string, owner: string, mission: string, id: string, action: string, expiresAt: number,
  actor: string, choice: RunnerApprovalChoice) {
  const mac = createHmac('sha256', key)
    .update(JSON.stringify(['nexo-runner-approval-v1', owner, mission, id, action, expiresAt, choice, actor])).digest('hex')
  return { actor, mac }
}

export function verifyRunnerApproval(key: string, owner: string, mission: string, id: string, action: string, expiresAt: number,
  choice: RunnerApprovalChoice, proof?: ReturnType<typeof signRunnerApproval>) {
  if (!proof || proof.actor !== owner || !/^[a-f0-9]{64}$/.test(proof.mac)) return false
  const expected = signRunnerApproval(key, owner, mission, id, action, expiresAt, proof.actor, choice)
  return timingSafeEqual(Buffer.from(expected.mac, 'hex'), Buffer.from(proof.mac, 'hex'))
}
