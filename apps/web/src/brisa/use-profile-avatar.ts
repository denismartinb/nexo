import { useQuery, useQueryClient } from '@tanstack/react-query'
import { request, sessionUserKey } from '../client'

type Avatar = { initials: string; photo: string | null }

export function useProfileAvatar(enabled: boolean) {
  const cache = useQueryClient(), uid = sessionUserKey(), key = ['brisa', uid, 'avatar']
  const query = useQuery({ queryKey: key, enabled, queryFn: ({ signal }) => request<Avatar>('me/avatar', { signal }), gcTime: 0 })
  async function save(photo: string | null) {
    const result = await request<Avatar>('me/avatar', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ photo }) })
    if (sessionUserKey() === uid) cache.setQueryData(key, result)
  }
  return { ...query.data, save, pending: query.isPending, unavailable: query.isError }
}
