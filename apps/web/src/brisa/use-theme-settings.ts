import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { request, sessionUserKey } from '../client'
import { applyTheme, savedTheme, type ThemeChoice } from './theme'

type Profile = { theme: ThemeChoice; firstName?: string }
export function useThemeSettings() {
  const uid = sessionUserKey(), cache = useQueryClient(), key = ['brisa', uid, 'settings']
  const profile = useQuery({ queryKey: key, queryFn: ({ signal }) => request<Profile>('me/settings', { signal }), gcTime: 0 })
  const [choice, setChoice] = useState(savedTheme), [pending, setPending] = useState(false), [error, setError] = useState('')
  const saving = useRef(false)
  useEffect(() => {
    if (!profile.data || saving.current) return
    setChoice(profile.data.theme); applyTheme(profile.data.theme)
  }, [profile.data])
  async function change(theme: ThemeChoice) {
    if (saving.current) return
    const previous = choice
    saving.current = true; setPending(true); setError(''); setChoice(theme); applyTheme(theme)
    try {
      const result = await request<Profile>('me/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme }) })
      if (sessionUserKey() === uid) cache.setQueryData(key, result)
    } catch {
      if (sessionUserKey() === uid) { setChoice(previous); applyTheme(previous); setError('No se ha guardado el tema. Vuelve a intentarlo.') }
    } finally { saving.current = false; setPending(false) }
  }
  return { choice, change, pending, error, firstName: profile.data?.firstName, loading: profile.isPending, unavailable: profile.isError, retry: () => void profile.refetch() }
}
