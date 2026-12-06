import { requireValue, sha256 } from './projects.mjs'

export function firestoreProjectEvents(db, now = Date.now) {
  async function append(uid, event, dedupeKey, sideEffect) {
    const mission = 'users/' + uid + '/missions/' + event.missionId
    await db.transaction(async tx => {
      const dedupe = mission + '/projectEventIds/' + sha256(dedupeKey)
      const [root, existing] = await Promise.all([tx.get(mission), tx.get(dedupe)])
      requireValue(root, 404, 'Misión no encontrada.')
      if (existing) return
      const seq = (root.eventSeq ?? 0) + 1
      const eventKey = mission + '/events/' + seq
      requireValue(!await tx.get(eventKey), 409, 'El contador de eventos no está sincronizado.')
      sideEffect(tx, mission)
      tx.set(mission, { ...root, eventSeq: seq, updatedAt: now(),
        ...(event.type === 'attention.requested' ? { attentionCount: (root.attentionCount ?? 0) + 1 } : {}) })
      tx.set(eventKey, { ...event, seq, at: now() })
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
