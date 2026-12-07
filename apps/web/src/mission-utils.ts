import type { Item,Mission,MissionState,Node,Starter } from './mission-types'

export const labels = { queued: 'En curso', running: 'En curso', waiting: 'Te necesita', paused: 'En pausa', completed: 'Completado', failed: 'Incompleto', cancelled: 'Cancelada' }
export const stepLabels = { queued: 'En curso', running: 'En curso', waiting: 'Te necesita', done: 'Completado', rejected: 'Rechazado', failed: 'Incompleto' }
export const risks = { cost: 'coste', publication: 'publicación', personal_data: 'datos personales', irreversible: 'acción irreversible' }
export const starters: Starter[] = [
  { label: 'Un encargo', goal: 'Ayúdame a preparar un plan claro para conseguir este objetivo: ' },
  { label: 'Una web', goal: 'Diseña una página web estática para presentar mi proyecto. Propón su estructura y contenido.', project: 'web' },
  { label: 'Una tabla', goal: 'Compara estas opciones en una tabla y termina con una recomendación: ' },
  { label: 'Una vigilancia', goal: 'Vigila una web y avísame cuando cambie.', automation: true },
]
export const formats = ['Texto', 'Tabla', 'Gráfico', 'Misión', 'Diseño', 'Web'] as const
export function running(state: MissionState) { return ['queued', 'running', 'waiting'].includes(state) }
export function stepState(node: Node, mission: Mission) { return mission.steps[node.id]?.state ?? 'queued' }
export function missionStatus(item: Pick<Item, 'state'>) { return labels[item.state] }
export function subagentStatus(node: Node, mission: Mission) { return stepLabels[stepState(node, mission)] }
export function activeNodes(mission?: Mission) { return mission?.plan.at(-1)?.nodes ?? [] }
export function currentOutput(node: Node, mission: Mission) {
  return mission.steps[node.id]?.output ?? mission.activity?.previews?.[node.id] ?? ''
}
export function statusClass(state: string) {
  if (['queued', 'running'].includes(state)) return 'is-active'
  if (state === 'waiting' || state === 'blocked') return 'is-waiting'
  if (state === 'done' || state === 'completed') return 'is-done'
  return 'is-failed'
}
