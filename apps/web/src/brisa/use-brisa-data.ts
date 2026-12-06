import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { request, sessionUserKey } from '../client'
import type { Mission, ModelCatalog } from '../mission-types'
import type { Rule, Agenda } from '../live-automations'

type TimelinePage = { missions: Mission[]; nextCursor: string | null }
type Day = { working: number; pending: number; missions: Mission[] }
export function useBrisaData(timelineEnabled = true) {
  const client = useQueryClient()
  const scope = ['brisa', sessionUserKey()] as const
  const day = useQuery({ queryKey: [...scope, 'day'], queryFn: ({ signal }) => request<Day>('day', { signal }),
    refetchInterval: query => query.state.data?.working ? 1200 : 5000, gcTime: 0 })
  const timeline = useInfiniteQuery({
    enabled: timelineEnabled,
    queryKey: [...scope, 'timeline'], initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => request<TimelinePage>('timeline' + (pageParam ? '?before=' + encodeURIComponent(pageParam) : ''), { signal }),
    getNextPageParam: page => page.nextCursor,
    refetchInterval: query => query.state.data?.pages.some(page => page.missions.some(mission => ['queued', 'running'].includes(mission.state))) ? 1200 : 5000,
    gcTime: 0,
  })
  const models = useQuery({ queryKey: [...scope, 'models'], queryFn: ({ signal }) => request<ModelCatalog>('models', { signal }), refetchInterval: 15_000, gcTime: 0 })
  const routines = useQuery({ queryKey: [...scope, 'routines'], queryFn: ({ signal }) => request<Rule[]>('automations', { signal }), refetchInterval: 5000, gcTime: 0 })
  const agenda = useQuery({ queryKey: [...scope, 'agenda'], queryFn: ({ signal }) => request<Agenda>('agenda', { signal }), refetchInterval: 5000, gcTime: 0 })
  const missions = Array.from(new Map(timeline.data?.pages.flatMap(page => page.missions).map(mission => [mission.id, mission])).values())
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id))
  const refresh = () => client.invalidateQueries({ queryKey: scope })
  const currentError = (timelineEnabled ? timeline.error : null) ?? day.error ?? routines.error ?? agenda.error ?? models.error
  const [error, setError] = useState<Error | null>(null)
  const recovered = [day, routines, agenda, models, ...(timelineEnabled ? [timeline] : [])].every(query => query.isSuccess)
  // An unsuccessful query clears its error while refetching. Keep the notice
  // until recovery is confirmed, rather than resizing the chat every poll.
  useEffect(() => {
    if (currentError) setError(currentError)
    else if (recovered) setError(null)
  }, [currentError, recovered])
  return { missions, day: day.data, models: models.data, rules: routines.data ?? [], agenda: agenda.data,
    loading: day.isPending || timelineEnabled && timeline.isPending, error,
    more: timeline.hasNextPage, fetchingMore: timeline.isFetchingNextPage, loadMore: () => timeline.fetchNextPage(), refresh }
}
