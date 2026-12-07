import { useEffect, useState } from 'react'

export type LegacyFrame = {
  revision: number; phase: 'agent' | 'manual' | 'approval' | 'finished'; title: string; url: string; jpeg?: string
  fields: { index: number; label: string }[]; forms: { index: number; method: string }[]
  approval?: { id: string; target: string; fields: string[] }; effect?: string
}
export type FullFrame = Omit<LegacyFrame, 'fields' | 'forms' | 'approval'> & {
  frameSequence: number; width: number; height: number; reason?: string; manualControl?: boolean; sessionApproval?: string
  navigationError?: string
  approval?: { id: string; target: string; label: string; fields: { name: string; value: string }[]; canApproveAll?: boolean }
  credential?: { id: string; origin: string; recipientOrigin?: string; fieldRef?: string }
  credentialResult?: { id: string; summary: string }
}
export type BrowserFrame = LegacyFrame | FullFrame
export const isFullFrame = (frame: BrowserFrame): frame is FullFrame => 'frameSequence' in frame

type Listener = (frame: BrowserFrame) => void
type Feed = { stream: EventSource; listeners: Set<Listener>; frame?: BrowserFrame }
const feeds = new Map<string, Feed>()
const sequence = (frame?: BrowserFrame) => frame && isFullFrame(frame) ? frame.frameSequence : 0

export function publishBrowserFrame(id: string, frame: BrowserFrame) {
  const feed = feeds.get(id)
  if (!feed || !Number.isInteger(frame.revision) || (feed.frame?.revision ?? -1) > frame.revision ||
      feed.frame?.revision === frame.revision && sequence(feed.frame) > sequence(frame)) return
  feed.frame = frame
  for (const notify of feed.listeners) notify(frame)
  if (frame.phase === 'finished') feed.stream.close()
}

function subscribe(id: string, listener: Listener) {
  let feed = feeds.get(id)
  if (!feed) {
    const created: Feed = { stream: openBrowserStream(id), listeners: new Set() }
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

function openBrowserStream(id: string) {
  const stream = new EventSource('/v1/browser/' + id + '/frames')
  stream.addEventListener('frame', event => {
    if (feeds.get(id)?.stream !== stream) return
    try { publishBrowserFrame(id, JSON.parse(event.data) as BrowserFrame) } catch { /* Ignore invalid frames. */ }
  })
  return stream
}

export function reconnectBrowserFrame(id: string) {
  const feed = feeds.get(id)
  if (!feed) return
  feed.stream.close()
  delete feed.frame
  feed.stream = openBrowserStream(id)
}

export function useBrowserFrame(id: string) {
  const [snapshot, setSnapshot] = useState<{ id: string; frame: BrowserFrame }>()
  useEffect(() => subscribe(id, frame => setSnapshot({ id, frame })), [id])
  return snapshot?.id === id ? snapshot.frame : undefined
}
