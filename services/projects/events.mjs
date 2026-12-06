import { appendMissionEvent } from '../../packages/contracts/src/mission-events.ts'
import { ProjectError, requireValue, sha256 } from './projects.mjs'

export function firestoreProjectEvents(db, now = Date.now, usersCollection = 'users') {
  async function append(uid, event, dedupeKey, sideEffect) {
    requireValue(/^[\w-]{1,128}$/.test(uid) && /^[\w-]{1,128}$/.test(event.missionId), 400, 'Misión no válida.')
    const mission = usersCollection + '/' + uid + '/missions/' + event.missionId
    await db.transaction(async tx => {
      const dedupe = mission + '/projectEventIds/' + sha256(dedupeKey)
      const [root, existing] = await Promise.all([tx.get(mission), tx.get(dedupe)])
      requireValue(root, 404, 'Misión no encontrada.')
      if (existing) return
      const seq = await appendMissionEvent(tx, mission, root, event, () => {
        throw new ProjectError(409, 'El contador de eventos no está sincronizado.')
      }, now())
      sideEffect(tx, mission)
      tx.set(dedupe, { seq })
    })
  }
  return {
    appendArtifact({ uid, dedupeKey, event }) {
      return append(uid, event, dedupeKey, (tx, mission) => {
        tx.set(mission + '/artifacts/' + event.artifact.id, event.artifact)
      })
    },
    appendAttention(uid, item) {
      return append(uid, { type: 'attention.requested', missionId: item.missionId, item }, item.id, (tx, mission) => {
        tx.set(mission + '/attention/' + item.id, item)
      })
    },
  }
}
