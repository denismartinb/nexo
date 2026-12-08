import { useEffect, useReducer } from 'react'
import type { MissionEvent, MissionSummary, UserStreamEvent } from '@nexo/contracts'

type Counters = Extract<UserStreamEvent, { type: 'counters' }>
type Flash = Extract<UserStreamEvent, { type: 'edge.flash' }>
type StreamEvent = MissionEvent | UserStreamEvent
type StreamState = {
  counters?: Counters
  flash?: Flash
  summaries: Map<string, MissionSummary>
  events: Map<string, Map<number, MissionEvent>>
}

const initialState: StreamState = { summaries: new Map(), events: new Map() }
const missionTypes = {
  'mission.started': true, 'mission.resumed': true, 'mission.paused': true, 'mission.waiting': true,
  'mission.completed': true, 'mission.failed': true, 'mission.cancelled': true,
  'status.changed': true, 'plan.updated': true, 'message.delta': true, 'message.completed': true, 'message.moved': true,
  'mission.display': true, 'line.updated': true, 'thread.item': true, 'attention.deferred': true,
  'ficha.proposed': true, 'ficha.started': true, 'section.updated': true, 'ficha.assumption': true,
  'tool.started': true, 'tool.completed': true, 'browser.frame': true,
  'artifact.created': true, 'artifact.updated': true, 'attention.requested': true, 'attention.resolved': true,
  'subagent.started': true, 'subagent.completed': true, 'memory.written': true, 'usage.updated': true,
} satisfies Partial<Record<MissionEvent['type'], true>>
const names = ['message', 'counters', 'mission.summary', 'routine.fired', 'edge.flash', 'suggestion.created', ...Object.keys(missionTypes)]

function reduce(state: StreamState, event: StreamEvent): StreamState {
  if (event.type === 'counters') return { ...state, counters: event }
  if (event.type === 'edge.flash') return state.flash?.id === event.id ? state : { ...state, flash: event }
  if (event.type === 'mission.summary') {
    const previous = state.summaries.get(event.mission.id)
    if (previous && previous.updatedAt > event.mission.updatedAt) return state
    return { ...state, summaries: new Map(state.summaries).set(event.mission.id, event.mission) }
  }
  if (!('missionId' in event && 'seq' in event)) return state
  const events = state.events.get(event.missionId)
  if (events?.has(event.seq)) return state
  return { ...state, events: new Map(state.events).set(event.missionId, new Map(events).set(event.seq, event)) }
}

export function useUserStream(onRoutine: () => void, enabled: boolean) {
  const [state, dispatch] = useReducer(reduce, initialState)
  useEffect(() => {
    if (!enabled) return
    const source = new EventSource('/v1/stream')
    const receive = (message: MessageEvent<string>) => {
      let event: StreamEvent
      try { event = JSON.parse(message.data) as StreamEvent }
      catch { return }
      if (!event || typeof event !== 'object') return
      if (event.type === 'routine.fired') onRoutine()
      else {
        if (event.type === 'thread.item' && event.item.kind === 'routine_card') onRoutine()
        dispatch(event)
      }
    }
    for (const name of names) source.addEventListener(name, receive as EventListener)
    return () => source.close()
  }, [onRoutine, enabled])
  return state
}
