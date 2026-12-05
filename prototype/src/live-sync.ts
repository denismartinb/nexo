type Snapshot = { id: string; events: { id: number }[]; activity?: { heartbeatAt: number } }

export function mergeSnapshot<T extends Snapshot>(current: T | undefined, next: T): T {
  if (current?.id !== next.id) return next
  const eventDifference = (current.events.at(-1)?.id ?? 0) - (next.events.at(-1)?.id ?? 0)
  return eventDifference > 0 || (!eventDifference && (current.activity?.heartbeatAt ?? 0) > (next.activity?.heartbeatAt ?? 0)) ? current : next
}
