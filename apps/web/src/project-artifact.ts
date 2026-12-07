import type { MissionEvent } from '../../../packages/contracts/src/events.ts'

type ProjectEvent = Extract<MissionEvent, { type: 'artifact.created' | 'artifact.updated' }>
export type EventCursor = { id: number } | { seq: number }
export type ResultEvent = { id: number } | MissionEvent
export const eventCursor = (event?: EventCursor) => event ? 'seq' in event ? event.seq : event.id : 0

export function artifactRevision(events: ResultEvent[], id?: string) {
  return events.reduce((latest, event) => 'type' in event &&
    (event.type === 'artifact.created' || event.type === 'artifact.updated') &&
    (id === undefined || event.artifact.id === id) ? Math.max(latest, event.seq) : latest, 0)
}

export function latestWebArtifact(events: ResultEvent[] = []) {
  return events.reduce<ProjectEvent | undefined>((latest, event) =>
    'type' in event && (event.type === 'artifact.created' || event.type === 'artifact.updated') &&
    event.artifact.kind === 'web' && event.seq > (latest?.seq ?? -1) ? event : latest, undefined)
}

export function selectedProjectVersion(versions: { version: number }[], selected: number | null) {
  return selected !== null && versions.some(item => item.version === selected) ? selected : versions[0]?.version
}
