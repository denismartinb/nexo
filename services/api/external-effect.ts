import type { Node } from './mission.ts'

const effects = [
  { verb: /^(?:compra(?:lo|la|los|las)?|comprame|paga(?:lo|la)?)\b/, title: 'Comprar', risk: 'cost' },
  { verb: /^(?:envia(?:selo|sela|lo|la|los|las|me)?|manda(?:selo|sela|lo|la|me)?)\b/, title: 'Enviar', risk: 'personal_data' },
  { verb: /^(?:publica(?:lo|la|los|las)?|difunde(?:lo|la)?)\b/, title: 'Publicar', risk: 'publication' },
] as const

export function externalEffect(goal: string, priorGoal = goal): Node | undefined {
  const normalize = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  const commands = goal.split(/(?:\s+y\s+|[;]\s*|\.\s+)/i)
    .map(command => command.trim().replace(/^(?:por favor[, ]+|quiero que\s+)*/i, ''))
  const effect = effects.find(({ verb }) => commands.some(command => verb.test(normalize(command))))
  if (!effect) return
  const command = commands.find(item => effect.verb.test(normalize(item)))!
  const subject = command.replace(/^\S+\s*/, '').trim() || priorGoal
  return { id: 'confirm-external-effect', title: (effect.title + ': ' + subject).slice(0, 100), tool: 'authorize', dependsOn: [], risks: [effect.risk],
    instruction: needsOutlookConnection(goal) ? 'Outlook no está conectado a Nexo. Puedes dar el visto bueno al borrador; el envío deberá hacerse desde Outlook.'
      : 'Tu visto bueno confirma la solicitud. Aquí solo puedo preparar el resultado para que tú completes la acción.' }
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
  const preview = new Set<string>()
  for (const node of nodes) {
    if (['research', 'draft', 'review'].includes(node.tool) && !node.risks.length && node.dependsOn.every(id => preview.has(id))) preview.add(node.id)
  }
  gate.dependsOn = [...preview]
  return [...nodes.filter(node => preview.has(node.id)), gate, ...nodes.filter(node => !preview.has(node.id))
    .map(node => ({ ...node, dependsOn: [...node.dependsOn, gate.id] }))]
}
