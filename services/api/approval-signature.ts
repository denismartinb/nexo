import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Decision, Node } from './mission.ts'

function signature(key: string, owner: string, decision: Decision, node: Node, actor: string) {
  return createHmac('sha256', key).update(JSON.stringify(['nexo-approval-v1', owner, actor, decision.id,
    decision.version, decision.stepId, decision.choice, decision.projectSha256 ?? null,
    node.tool, node.title, node.instruction, node.dependsOn, node.risks])).digest()
}

export function signApproval(key: string, owner: string, decision: Decision, node: Node, actor: string) {
  return { actor, mac: signature(key, owner, decision, node, actor).toString('hex') }
}

export function verifyApproval(key: string, owner: string, decision: Decision, node: Node) {
  const proof = decision.proof
  return !!proof && proof.actor === owner && /^[a-f0-9]{64}$/.test(proof.mac) &&
    timingSafeEqual(signature(key, owner, decision, node, proof.actor), Buffer.from(proof.mac, 'hex'))
}
