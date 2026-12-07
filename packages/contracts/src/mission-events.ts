import type { MissionEvent } from './events.js'

type WithoutSequence<T> = T extends MissionEvent ? Omit<T, 'seq' | 'at'> : never
type Event = WithoutSequence<MissionEvent>
type Mission = Record<string, unknown> & { eventSeq?: number; attentionCount?: number }

export const missionEventDocumentId = (seq: number) => String(seq).padStart(16, '0')

export async function appendMissionEvent(
  tx: { get(path: string): Promise<unknown>; set(path: string, data: Record<string, unknown>): void },
  mission: string, root: Mission, event: Event, onConflict: () => never, at = Date.now(),
) {
  const seq = (root.eventSeq ?? 0) + 1
  const path = mission + '/events/' + missionEventDocumentId(seq)
  if (!Number.isSafeInteger(seq) || seq < 1 || await tx.get(path)) onConflict()
  tx.set(mission, { ...root, eventSeq: seq, updatedAt: at,
    ...(event.type === 'attention.requested' ? { attentionCount: (root.attentionCount ?? 0) + 1 } : {}) })
  tx.set(path, { ...event, seq, at })
  return seq
}
