import { appendMissionEvent } from '../../packages/contracts/src/mission-events.ts'
import { ProjectError, requireValue, sha256, validUserId } from './projects.mjs'

export function firestoreProjectEvents(db, now = Date.now, usersCollection = 'users') {
  async function append(uid, event, dedupeKey, sideEffect, launchSeq, transaction) {
    requireValue(validUserId(uid) && /^[\w-]{1,128}$/.test(event.missionId), 400, 'Misión no válida.')
    const mission = usersCollection + '/' + uid + '/missions/' + event.missionId
    const write = async tx => {
      const dedupe = mission + '/projectEventIds/' + sha256(dedupeKey)
      const [root, existing] = await Promise.all([tx.get(mission), tx.get(dedupe)])
      requireValue(root, 404, 'Misión no encontrada.')
      requireValue(launchSeq === undefined || root.launchSeq === launchSeq && root.state === 'running', 409, 'Ejecución no vigente.')
      if (existing) return
      const seq = await appendMissionEvent(tx, mission, root, event, () => {
        throw new ProjectError(409, 'El contador de eventos no está sincronizado.')
      }, now())
      sideEffect(tx, mission)
      tx.set(dedupe, { seq })
    }
    await (transaction ? write(transaction) : db.transaction(write))
  }
  return {
    appendArtifact({ uid, dedupeKey, event, launchSeq, transaction }) {
      return append(uid, event, dedupeKey, (tx, mission) => {
        tx.set(mission + '/artifacts/' + event.artifact.id, event.artifact)
      }, launchSeq, transaction)
    },
    appendAttention(uid, item) {
      return append(uid, { type: 'attention.requested', missionId: item.missionId, item }, item.id, (tx, mission) => {
        tx.set(mission + '/attention/' + item.id, item)
      })
    },
  }
}
