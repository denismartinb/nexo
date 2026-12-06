import type { Node } from './mission.ts'

const effects = [
  { verb: /^(?:compra(?:lo|la|los|las)?|comprame|paga(?:lo|la)?)\b/, title: 'Revisar la compra', risk: 'cost' },
  { verb: /^(?:envia(?:selo|sela|lo|la|los|las|me)?|manda(?:selo|sela|lo|la|me)?)\b/, title: 'Revisar el envío', risk: 'personal_data' },
  { verb: /^(?:publica(?:lo|la|los|las)?|difunde(?:lo|la)?)\b/, title: 'Revisar la publicación', risk: 'publication' },
] as const

function externalEffect(goal: string): Node | undefined {
  const commands = goal.toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/^\s*(?:por favor[, ]+|quiero que\s+)*\s*/, '').split(/(?:\s+y\s+|[.;]\s*)/)
  const effect = effects.find(({ verb }) => commands.some(command => verb.test(command.trim())))
  if (!effect) return
  return { id: 'confirm-external-effect', title: effect.title, tool: 'authorize', dependsOn: [], risks: [effect.risk],
    instruction: 'Si apruebas, prepararé el encargo para que tú puedas completar la acción. Nexo no hará la compra, el envío ni la publicación.' }
}

export function needsOutlookConnection(text: string) {
  const normalized = text.normalize('NFD').replace(/\p{M}/gu, '')
  return /\boutlook\b/i.test(normalized) && /\b(?:envia|manda)/i.test(normalized)
}

export function requireExternalEffectReview(nodes: Node[], goal: string) {
  const gate = externalEffect(goal)
  if (!gate || nodes.some(node => node.tool === 'project-release')) return nodes
  if (nodes.length === 12) return [gate]
  for (let i = 1; nodes.some(node => node.id === gate.id); i++) gate.id = 'confirm-external-effect-' + i
  return [gate, ...nodes.map(node => node.dependsOn.length ? node : { ...node, dependsOn: [gate.id] })]
}
