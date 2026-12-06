import type { Mission } from '../mission-types'

/** Recovery details remain available to the engine, not as a verifier report in chat. */
export function missionBlockMessage(block: Mission['block']) {
  return block?.kind === 'recovery' ? 'No he podido completar este encargo. Conservo el trabajo preparado.' : block?.message
}
