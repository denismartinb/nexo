import { eventCursor, type EventCursor } from './project-artifact.ts'

type Snapshot = { id: string; events: EventCursor[]; activity?: { heartbeatAt: number } }

export function mergeSnapshot<T extends Snapshot>(current: T | undefined, next: T): T {
  if (current?.id !== next.id) return next
  const eventDifference = eventCursor(current.events.at(-1)) - eventCursor(next.events.at(-1))
  return eventDifference > 0 || (!eventDifference && (current.activity?.heartbeatAt ?? 0) > (next.activity?.heartbeatAt ?? 0)) ? current : next
}
