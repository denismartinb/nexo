type Snapshot = { id: string; events: { id: number }[] }

export function mergeSnapshot<T extends Snapshot>(current: T | undefined, next: T): T {
  return current?.id === next.id && (current.events.at(-1)?.id ?? 0) > (next.events.at(-1)?.id ?? 0) ? current : next
}
