import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { request, sessionUserKey } from '../client'
import { preference, savePreference } from './preferences'
import { applyTheme, applyPalette, savedPalette, savedTheme, type Palette, type ThemeChoice } from './theme'

export type Quality = 'rapida' | 'equilibrada' | 'maxima'
type Profile = { theme?: ThemeChoice; palette?: Palette; displayName?: string; firstName?: string; quality?: Quality; provider?: 'vertex' | 'claude'; vertexModel?: string }
export function useThemeSettings(runner = false) {
  const uid = sessionUserKey(), cache = useQueryClient(), key = ['brisa', uid, 'settings']
  const profile = useQuery({ queryKey: key, queryFn: ({ signal }) => request<Profile>('me/settings', { signal }), gcTime: 0 })
  const [choice, setChoice] = useState(savedTheme), [pending, setPending] = useState(false), [error, setError] = useState('')
  const [palette, setPalette] = useState(savedPalette)
  const qualityKey = 'quality'
  const [localQuality, setLocalQuality] = useState<Quality | ''>(() => preference(qualityKey, ['rapida', 'equilibrada', 'maxima', ''], ''))
  const [qualityPending, setQualityPending] = useState(false), [qualityError, setQualityError] = useState('')
  const [modelPending, setModelPending] = useState(false), [modelError, setModelError] = useState('')
  const saving = useRef(false)
  useEffect(() => {
    if (!profile.data?.theme || saving.current) return
    setChoice(profile.data.theme); applyTheme(profile.data.theme)
    if (profile.data.palette) { setPalette(profile.data.palette); applyPalette(profile.data.palette) }
  }, [profile.data])
  async function changeProfile(input: Pick<Profile, 'palette' | 'displayName'>) {
    if (saving.current) return
    const previous = palette
    const previousProfile = cache.getQueryData<Profile>(key)
    saving.current = true; setPending(true); setError('')
    if (input.palette) { setPalette(input.palette); applyPalette(input.palette) }
    if (input.displayName) cache.setQueryData<Profile>(key, current => ({ ...current, displayName: input.displayName, firstName: input.displayName!.split(/\s+/)[0] }))
    try {
      const result = await request<Profile>('me/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
      if (sessionUserKey() === uid) {
        cache.setQueryData<Profile>(key, current => ({ ...current, ...result }))
        void cache.invalidateQueries({ queryKey: ['brisa', uid, 'avatar'] })
      }
    } catch {
      if (sessionUserKey() === uid) {
        if (input.palette) { setPalette(previous); applyPalette(previous) }
        if (input.displayName) cache.setQueryData(key, previousProfile)
        setError('No se ha guardado el cambio. Vuelve a intentarlo.')
      }
    } finally { saving.current = false; setPending(false) }
  }
  async function change(theme: ThemeChoice) {
    if (saving.current) return
    const previous = choice
    saving.current = true; setPending(true); setError(''); setChoice(theme); applyTheme(theme)
    try {
      const result = await request<Profile>('me/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme }) })
      if (sessionUserKey() === uid) cache.setQueryData<Profile>(key, current => ({ ...current, theme, ...result }))
    } catch {
      if (sessionUserKey() === uid) { setChoice(previous); applyTheme(previous); setError('No se ha guardado el tema. Vuelve a intentarlo.') }
    } finally { saving.current = false; setPending(false) }
  }
  async function changeQuality(quality: Quality) {
    if (saving.current) return
    if (profile.data?.quality === undefined) {
      setLocalQuality(quality); savePreference(qualityKey, quality)
      return
    }
    saving.current = true; setQualityPending(true); setQualityError('')
    try {
      const result = await request<Profile>('me/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quality }) })
      if (sessionUserKey() === uid) {
        cache.setQueryData<Profile>(key, current => ({ ...current, quality, ...result }))
        if (runner) { setLocalQuality(quality); savePreference(qualityKey, quality) }
      }
    } catch (reason) {
      if (sessionUserKey() === uid) setQualityError(reason instanceof Error ? reason.message : 'No se ha guardado la calidad.')
    } finally { saving.current = false; setQualityPending(false) }
  }
  async function changeModel(input: Pick<Profile, 'provider' | 'vertexModel'>) {
    if (saving.current) return
    saving.current = true; setModelPending(true); setModelError('')
    try {
      const result = await request<Profile>('me/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
      if (sessionUserKey() === uid) {
        cache.setQueryData<Profile>(key, current => ({ ...current, ...result }))
        if (runner) { setLocalQuality(''); savePreference(qualityKey, '') }
      }
    } catch {
      if (sessionUserKey() === uid) setModelError('No se ha guardado el modelo. Vuelve a intentarlo.')
    } finally { saving.current = false; setModelPending(false) }
  }
  const saved = profile.data
  const vertexQuality: Quality = saved?.vertexModel === 'claude-haiku-5-5' ? 'rapida' : saved?.vertexModel === 'claude-sonnet-5-5' ? 'equilibrada' : 'maxima'
  const nativeQuality = localQuality || (saved?.provider !== 'claude' && saved?.vertexModel ? vertexQuality : saved?.quality) || (saved?.provider === 'claude' ? 'equilibrada' : 'maxima')
  return { choice, change, palette, changeProfile, displayName: profile.data?.displayName, pending, error, firstName: profile.data?.firstName, loading: profile.isPending, unavailable: profile.isError,
    provider: profile.data?.provider ?? 'vertex', vertexModel: profile.data?.vertexModel, changeModel, modelPending, modelError,
    quality: runner ? nativeQuality : saved?.quality ?? (localQuality || 'equilibrada'), qualityIsServerSetting: profile.data?.quality !== undefined,
    changeQuality, qualityPending, qualityError, retry: () => void profile.refetch() }
}
