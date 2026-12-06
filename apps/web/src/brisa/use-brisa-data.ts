import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { request, sessionUserKey } from '../client'
import type { AttentionItem, MissionSummary } from '@nexo/contracts'
import type { Item, Mission } from '../mission-types'
import type { Rule, Agenda } from '../live-automations'
import { missionFromEvents, type MissionDocument } from './f1-mission'
import { useUserStream } from './stream'

type Snapshot = MissionDocument | Mission | Item
type TimelinePage = { missions: Snapshot[]; nextCursor?: string | number | null }

export function useBrisaData(targetId?: string) {
  const client = useQueryClient()
  const uid = sessionUserKey()
  const scope = ['brisa', uid] as const
  const onRoutine = useCallback(() => {
    void client.invalidateQueries({ queryKey: ['brisa', uid, 'routines'] })
    void client.invalidateQueries({ queryKey: ['brisa', uid, 'agenda'] })
  }, [client, uid])
  const stream = useUserStream(onRoutine)
  const timeline = useInfiniteQuery({
    queryKey: [...scope, 'timeline'], initialPageParam: null as string | number | null,
    queryFn: async ({ pageParam, signal }) => {
      const page = await request<TimelinePage | Snapshot[]>('missions' + (pageParam ? '?cursor=' + encodeURIComponent(pageParam) : ''), { signal })
      return Array.isArray(page) ? { missions: page, nextCursor: null } : page
    },
    getNextPageParam: page => page.nextCursor,
  })
  const detail = useQuery({ queryKey: [...scope, 'mission', targetId], enabled: !!targetId,
    queryFn: ({ signal }) => request<Mission | MissionDocument>('missions/' + encodeURIComponent(targetId!), { signal }) })
  const f1 = timeline.data?.pages.some(page => page.missions.some(isF1)) || !!detail.data && isF1(detail.data)
  const attention = useQuery({ enabled: !!f1, queryKey: [...scope, 'attention'],
    queryFn: async ({ signal }) => {
      const result = await request<AttentionItem[] | { items: AttentionItem[] }>('attention?state=open', { signal })
      return Array.isArray(result) ? result : result.items
    } })
  const routines = useQuery({ queryKey: [...scope, 'routines'], queryFn: ({ signal }) => request<Rule[]>('automations', { signal }) })
  const agenda = useQuery({ queryKey: [...scope, 'agenda'], queryFn: ({ signal }) => request<Agenda>('agenda', { signal }) })
  const snapshots = new Map<string, Snapshot>()
  for (const mission of timeline.data?.pages.flatMap(page => page.missions) ?? []) snapshots.set(mission.id, mission)
  if (detail.data) snapshots.set(detail.data.id, detail.data)
  for (const [id, summary] of stream.summaries) if (!snapshots.has(id)) snapshots.set(id, summary)
  const missions = [...snapshots.values()].map(snapshot => {
    if (isF1(snapshot)) return missionFromEvents(snapshot, stream.summaries.get(snapshot.id), stream.events.get(snapshot.id),
      attention.data?.filter(item => item.missionId === snapshot.id))
    return 'chat' in snapshot ? snapshot : { ...snapshot, chat: [], decisions: [], plan: [], steps: {}, events: [] }
  }).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id))
  const counters = stream.counters
  const refresh = () => client.invalidateQueries({ queryKey: scope })
  const refetchRoutines = () => client.invalidateQueries({ queryKey: [...scope, 'routines'] })
  const refetchAgenda = () => client.invalidateQueries({ queryKey: [...scope, 'agenda'] })
  const refetchMission = () => client.invalidateQueries({ queryKey: [...scope, 'mission', targetId] })
  const activeMission = targetId && (detail.data || stream.summaries.has(targetId)) ? missions.find(mission => mission.id === targetId) : undefined
  return { missions, activeMission, detailLoading: !!targetId && detail.isPending,
    working: counters?.running ?? missions.filter(mission => mission.state === 'running' || mission.state === 'queued').length,
    pending: counters?.attentionOpen ?? missions.reduce((sum, mission) => sum + (mission.f1?.attentionCount ?? Number(mission.state === 'waiting')), 0),
    rules: routines.data ?? [], agenda: agenda.data, loading: timeline.isPending,
    error: detail.error ?? timeline.error ?? routines.error ?? agenda.error ?? attention.error,
    more: timeline.hasNextPage, fetchingMore: timeline.isFetchingNextPage, loadMore: () => timeline.fetchNextPage(),
    refresh, refetchRoutines, refetchAgenda, refetchMission }
}

function isF1(snapshot: Snapshot): snapshot is MissionSummary & MissionDocument {
  return 'attentionCount' in snapshot
}
