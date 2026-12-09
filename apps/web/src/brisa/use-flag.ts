// Banderas del usuario para la interfaz (P02). Misma consulta que el enrutador (P15): una sola petición para todas.
import { useQuery } from '@tanstack/react-query'
import { optionalRequest, sessionUserKey } from '../client'

export function useFlags(enabled = true) {
  return useQuery({ queryKey: ['brisa', sessionUserKey(), 'flags'], enabled,
    queryFn: async ({ signal }) => (await optionalRequest<{ flags: { name: string; mode: string }[] }>('me/flags', { signal }))?.flags ?? [] })
}

export function useFlagOn(name: string, enabled = true) {
  return !!useFlags(enabled).data?.some(flag => flag.name === name && flag.mode === 'on')
}
