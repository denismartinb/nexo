import { useQueries,useQuery,useQueryClient } from '@tanstack/react-query'
import { useEffect,type Dispatch,type SetStateAction } from 'react'
import { request } from './client'
import { missionAttention } from './live-attention'
import type { Agenda,Rule } from './live-automations'
import type { ClaudeStatus } from './live-claude'
import { mergeSnapshot } from './live-sync'
import type { Item,Mission,ModelCatalog } from './mission-types'

type Setter<T> = Dispatch<SetStateAction<T>>
type Options = {
  selected: string; attentionIds: string; restricted: boolean
  setItems: Setter<Item[]>; setModels: Setter<ModelCatalog | undefined>
  setClaude: Setter<ClaudeStatus>; setRules: Setter<Rule[]>; setAgenda: Setter<Agenda>
  setBrowserAvailable: Setter<boolean>; setCanvasAvailable: Setter<boolean>
  setMission: Setter<Mission | undefined>; setAttentionDetails: Setter<Record<string, Mission>>
  setError: Setter<string>
}

// All temporary polling lives here until /v1/stream replaces it in F1.
// Query keys deduplicate readers; AbortSignal cancels obsolete requests.
function useResource<T>(path: string, interval: number | false = false, enabled = true) {
  return useQuery({ queryKey: ['nexo', path], enabled,
    queryFn: ({ signal }) => request<T>(path, { signal }),
    refetchInterval: interval, staleTime: 1000, retry: false, gcTime: 0 })
}

export function useWorkspaceQueries(options: Options) {
  const { selected, attentionIds, restricted, setItems, setModels, setClaude, setRules, setAgenda,
    setBrowserAvailable, setCanvasAvailable, setMission, setAttentionDetails, setError } = options
  const client = useQueryClient()
  const list = useResource<Item[]>('missions', 5000)
  const models = useResource<ModelCatalog>('models')
  const claude = useResource<ClaudeStatus>('claude')
  const rules = useResource<Rule[]>('automations', 5000)
  const agenda = useResource<Agenda>('agenda', 5000)
  const browser = useResource<{ available: boolean }>('browser', false, !restricted)
  const canvas = useResource<{ available: boolean }>('canvas', false, !restricted)
  const detail = useResource<Mission>('missions/' + selected, 1200, !!selected)
  const attention = useQueries({ queries: attentionIds.split(',').filter(id => id && id !== selected).map(id => ({
    queryKey: ['nexo', 'missions/' + id], queryFn: ({ signal }: { signal: AbortSignal }) => request<Mission>('missions/' + id, { signal }),
    refetchInterval: 5000, retry: false, gcTime: 0,
  })) })

  useEffect(() => { if (list.data) setItems(list.data) }, [list.data, setItems])
  useEffect(() => { if (models.data) setModels(models.data) }, [models.data, setModels])
  useEffect(() => { if (claude.data) setClaude(claude.data) }, [claude.data, setClaude])
  useEffect(() => { if (rules.data) setRules(rules.data) }, [rules.data, setRules])
  useEffect(() => { if (agenda.data) setAgenda(agenda.data) }, [agenda.data, setAgenda])
  useEffect(() => { if (browser.data) setBrowserAvailable(browser.data.available) }, [browser.data, setBrowserAvailable])
  useEffect(() => { if (canvas.data) setCanvasAvailable(canvas.data.available) }, [canvas.data, setCanvasAvailable])
  useEffect(() => {
    const next = detail.data
    if (!selected || !next || next.id !== selected) return
    setMission(current => mergeSnapshot(current, next))
    setItems(current => current.map(item => item.id === next.id
      ? { ...item, goal: next.goal, state: next.state, ...missionAttention(next), createdAt: next.createdAt } : item))
    setAttentionDetails(current => ({ ...current, [next.id]: next }))
  }, [detail.data, selected, setMission, setItems, setAttentionDetails])
  useEffect(() => { if (detail.error && selected) setError(detail.error.message) }, [detail.error, selected, setError])
  // useQueries returns a new array, so depend on its stable data snapshots.
  const results = attention.map(query => query.data)
  const updated = attention.map(query => query.dataUpdatedAt).join(',')
  useEffect(() => {
    const next = Object.fromEntries(results.filter((value): value is Mission => !!value).map(value => [value.id, value]))
    if (Object.keys(next).length) setAttentionDetails(current => ({ ...current, ...next }))
  }, [updated, attentionIds, setAttentionDetails])
  return () => client.invalidateQueries({ queryKey: ['nexo'] })
}
