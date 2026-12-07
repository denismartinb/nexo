import type { Mission } from '../mission-types'

/** Recovery details remain available to the engine, not as a verifier report in chat. */
export function missionBlockMessage(block: Mission['block']) {
  if (block?.kind === 'quota') return 'Has alcanzado un límite de uso. Puedes continuar cuando vuelva a estar disponible.'
  if (block?.kind === 'access') return 'No tengo el acceso necesario para continuar con este encargo.'
  return block?.kind === 'recovery' && ['No pude comprobar que la entrega usara los archivos adjuntos.',
    'No pude entregar el vídeo reproducible solicitado.',
    'No pude generar la presentación solicitada después de varios intentos.',
    'Puedo generar entre 1 y 100 diapositivas por presentación.'].includes(block.message)
    ? block.message : 'No pude validar la entrega después de varios intentos. El trabajo preparado se ha conservado.'
}

export function canRetryMission(mission: Mission) {
  if (mission.readOnly) return false
  if (mission.f1) return mission.state === 'failed' && !!mission.f1.retryable
  if (mission.state === 'waiting' && mission.block) return mission.block.kind !== 'recovery'
  if (mission.state !== 'failed' || mission.browserUrl) return false
  const plan = mission.plan.at(-1)
  return !plan || plan.nodes.some(node => mission.steps[node.id]?.state === 'failed' &&
    node.dependsOn.every(id => mission.steps[id]?.state === 'done'))
}
