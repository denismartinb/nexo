import { useEffect, useState } from 'react'

export type BrowserFrame = {
  revision: number; frameSequence?: number; phase: 'agent' | 'manual' | 'approval' | 'finished'; title: string; url: string; jpeg?: string
  fields: { index: number; label: string }[]; forms: { index: number; method: string }[]
  approval?: { id: string; target: string; fields: string[] }; effect?: string
}

type Listener = (frame: BrowserFrame) => void
type Feed = { stream: EventSource; listeners: Set<Listener>; frame?: BrowserFrame }
const feeds = new Map<string, Feed>()

function subscribe(id: string, listener: Listener) {
  let feed = feeds.get(id)
  if (!feed) {
    const created: Feed = { stream: new EventSource('/v1/browser/' + id + '/frames'), listeners: new Set() }
    created.stream.addEventListener('frame', event => {
      try {
        const frame: BrowserFrame = JSON.parse(event.data)
        if (!Number.isInteger(frame.revision) || (created.frame?.revision ?? -1) > frame.revision ||
          created.frame?.revision === frame.revision && (created.frame.frameSequence ?? 0) > (frame.frameSequence ?? 0)) return
        created.frame = frame
        for (const notify of created.listeners) notify(frame)
        if (frame.phase === 'finished') created.stream.close()
      } catch { /* Ignore invalid frames. */ }
    })
    feeds.set(id, created)
    feed = created
  }
  const current = feed
  current.listeners.add(listener)
  if (current.frame) listener(current.frame)
  return () => {
    current.listeners.delete(listener)
    if (!current.listeners.size) { current.stream.close(); feeds.delete(id) }
  }
}

export function useBrowserFrame(id: string) {
  const [snapshot, setSnapshot] = useState<{ id: string; frame: BrowserFrame }>()
  useEffect(() => subscribe(id, frame => setSnapshot({ id, frame })), [id])
  return snapshot?.id === id ? snapshot.frame : undefined
}
