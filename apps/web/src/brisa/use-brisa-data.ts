import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { optionalRequest, post, request, sessionUserKey } from '../client'
import { mergeSnapshot } from '../live-sync'
import type { AttentionItem, MissionSummary } from '@nexo/contracts'
import type { Item, Mission, ModelCatalog } from '../mission-types'
import type { Rule, Agenda } from '../live-automations'
import { missionFromEvents, type MissionDocument } from './f1-mission'
import { attentionCount } from './mission-list'
import { useUserStream } from './stream'
import { brisaMission } from './runner-mission'

type Snapshot = MissionDocument | Mission | Item
type TimelinePage = { missions: Snapshot[]; nextCursor?: string | number | null }
type Day = { working: number; pending: number; missions: Mission[] }

export function useBrisaData(targetId?: string) {
  const client = useQueryClient()
  const uid = sessionUserKey()
  const scope = ['brisa', uid] as const
  const detailFailures = useRef({ uid, id: targetId, count: 0 })
  if (detailFailures.current.uid !== uid || detailFailures.current.id !== targetId) detailFailures.current = { uid, id: targetId, count: 0 }
  // Prueba en dev19 (9-dic): una ráfaga de `routine.fired` lanzaba decenas de peticiones a la vez. Se agrupan en una.
  const routineTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(routineTimer.current), [])
  const onRoutine = useCallback(() => {
    if (routineTimer.current) return
    routineTimer.current = setTimeout(() => {
      routineTimer.current = undefined
      void client.invalidateQueries({ queryKey: ['brisa', uid, 'routines'] })
      void client.invalidateQueries({ queryKey: ['brisa', uid, 'agenda'] })
    }, 800)
  }, [client, uid])
  const attention = useQuery({ queryKey: [...scope, 'attention'],
    queryFn: async ({ signal }) => (await optionalRequest<AttentionItem[] | { items: AttentionItem[] }>('attention?state=open', { signal })) ?? null })
  const runner = !!attention.data
  const stream = useUserStream(onRoutine, runner)
  const ready = attention.isSuccess || attention.isError
  const day = useQuery({ queryKey: [...scope, 'day'], enabled: ready && !runner,
    queryFn: ({ signal }) => request<Day>('day', { signal }), refetchInterval: query => query.state.data?.working ? 1200 : 5000 })
  const models = useQuery({ queryKey: [...scope, 'models'], enabled: ready && !runner,
    queryFn: async ({ signal }) => (await optionalRequest<ModelCatalog>('models', { signal })) ?? null, refetchInterval: 15000 })
  const timeline = useInfiniteQuery({
    queryKey: [...scope, 'timeline', runner], enabled: ready && (runner || !targetId), initialPageParam: null as string | number | null,
    queryFn: async ({ pageParam, signal }) => {
      const page = await request<TimelinePage | Snapshot[]>((runner ? 'missions' : 'timeline') +
        (pageParam ? (runner ? '?cursor=' : '?before=') + encodeURIComponent(pageParam) : ''), { signal })
      return Array.isArray(page) ? { missions: page, nextCursor: null } : page
    },
    getNextPageParam: page => page.nextCursor,
    refetchInterval: query => runner ? false : query.state.data?.pages.some(page => page.missions.some(m => m.state === 'queued' || m.state === 'running')) ? 1200 : 5000,
  })
  const detail = useQuery({ queryKey: [...scope, 'mission', targetId], enabled: !!targetId,
    queryFn: async ({ signal }) => {
      const failures = detailFailures.current
      const value = await request<MissionDocument | Parameters<typeof brisaMission>[0]>('missions/' + encodeURIComponent(targetId!), { signal })
        .then(value => { failures.count = 0; return value }, error => {
          if (!signal.aborted) failures.count++
          throw error
        })
      if (isF1(value as Snapshot)) return value as MissionDocument
      return mergeSnapshot(client.getQueryData<Mission>([...scope, 'mission', targetId]), brisaMission(value as Parameters<typeof brisaMission>[0]))
    }, refetchInterval: query => {
      const mission = query.state.data
      if (!mission || isF1(mission) || mission.runner) return false
      const interval = mission.state === 'queued' || mission.state === 'running' ? 1200 : mission.state === 'waiting' ? 5000 : false
      return interval && runner ? Math.min(interval * 2 ** detailFailures.current.count, 30_000) : interval
    } })
  const routines = useQuery({ queryKey: [...scope, 'routines'], queryFn: ({ signal }) => request<Rule[]>('automations', { signal }), refetchInterval: runner ? false : 5000 })
  const agenda = useQuery({ queryKey: [...scope, 'agenda'], queryFn: ({ signal }) => request<Agenda>('agenda', { signal }), refetchInterval: runner ? false : 5000 })
  const snapshots = new Map<string, Snapshot>()
  for (const mission of [...(day.data?.missions ?? []), ...(timeline.data?.pages.flatMap(page => page.missions) ?? [])]) snapshots.set(mission.id, mission)
  if (detail.data) snapshots.set(detail.data.id, detail.data)
  for (const [id, summary] of stream.summaries) if (!snapshots.has(id)) snapshots.set(id, summary)
  const attentionItems = Array.isArray(attention.data) ? attention.data : attention.data?.items
  const missions = [...snapshots.values()].map(snapshot => {
    if (isF1(snapshot)) return missionFromEvents(snapshot, stream.summaries.get(snapshot.id), stream.events.get(snapshot.id),
      attentionItems?.filter(item => item.missionId === snapshot.id))
    return 'chat' in snapshot ? snapshot : { ...snapshot, chat: [], decisions: [], plan: [], steps: {}, events: [] }
  }).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id))
  const counters = stream.counters
  const refresh = () => client.invalidateQueries({ queryKey: scope })
  const refetchMission = (id: string) => client.invalidateQueries({ queryKey: [...scope, 'mission', id], exact: true })
  const refetchRoutines = () => client.invalidateQueries({ queryKey: [...scope, 'routines'] })
  const refetchAgenda = () => client.invalidateQueries({ queryKey: [...scope, 'agenda'] })
  const since = detail.data && isF1(detail.data) ? detail.data.since : undefined
  const markSeen = async (missionId: string, throughSeq: number) => {
    await post('missions/' + encodeURIComponent(missionId) + '/seen', { throughSeq })
    await refetchMission(missionId)
  }
  const activeMission = targetId && (detail.data || stream.summaries.has(targetId)) ? missions.find(mission => mission.id === targetId) : undefined
  // Prueba en dev19 (9-dic): la agenda es secundaria; si falla, sus secciones no salen, pero no tapa la pantalla con un aviso fijo.
  const expected = [attention, routines, ...(runner || !targetId ? [timeline] : []), ...(runner ? [] : [day]), ...(targetId ? [detail] : [])]
  const observedError = expected.find(query => query.error)?.error
  const recovered = expected.every(query => query.isSuccess)
  const [error, setError] = useState<Error | null>(null)
  useEffect(() => {
    if (observedError) setError(observedError)
    else if (recovered) setError(null)
  }, [observedError, recovered])
  return { missions, runner, ready, models: models.data, activeMission, detailLoading: !!targetId && detail.isPending,
    working: counters?.running ?? day.data?.working ?? missions.filter(mission => mission.state === 'running' || mission.state === 'queued').length,
    pending: counters?.attentionOpen ?? day.data?.pending ?? missions.reduce((sum, mission) => sum + attentionCount(mission), 0),
    rules: routines.data ?? [], agenda: agenda.data, flash: stream.flash, since, markSeen, loading: !ready || (!targetId && timeline.isPending) || (!runner && day.isPending),
    error,
    more: timeline.hasNextPage, fetchingMore: timeline.isFetchingNextPage, loadMore: () => timeline.fetchNextPage(), refresh, refetchMission, refetchRoutines, refetchAgenda }
}

function isF1(snapshot: Snapshot): snapshot is MissionSummary & MissionDocument {
  return 'attentionCount' in snapshot
}
