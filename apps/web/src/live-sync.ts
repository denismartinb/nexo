type Cursor = { id: number } | { seq: number }
type Snapshot = { id: string; events: Cursor[]; activity?: { heartbeatAt: number } }
const cursor = (event?: Cursor) => event ? 'seq' in event ? event.seq : event.id : 0

export function mergeSnapshot<T extends Snapshot>(current: T | undefined, next: T): T {
  if (current?.id !== next.id) return next
  const eventDifference = cursor(current.events.at(-1)) - cursor(next.events.at(-1))
  return eventDifference > 0 || (!eventDifference && (current.activity?.heartbeatAt ?? 0) > (next.activity?.heartbeatAt ?? 0)) ? current : next
}
