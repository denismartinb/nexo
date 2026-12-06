import type { MissionEvent } from '../../packages/contracts/src/events.ts'

type Envelope = Pick<MissionEvent, 'seq' | 'at' | 'missionId'>
type Payload<T> = T extends MissionEvent ? Omit<T, keyof Envelope> : never
export type EventPayload = Payload<MissionEvent>

export function missionEvent(missionId: string, seq: number, payload: EventPayload, at = Date.now()): MissionEvent {
  return { ...payload, missionId, seq, at } as MissionEvent
}
