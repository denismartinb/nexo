import { useEffect, useRef, useState } from 'react'
import { del, sessionUserKey } from '../client'

export function useChatDeletion(refresh: () => Promise<unknown>) {
  const uid = sessionUserKey()
  const [removed, setRemoved] = useState<Record<string, ReadonlySet<string>>>({})
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const [pending, setPending] = useState<string[]>([]), [error, setError] = useState('')
  useEffect(() => () => { for (const timer of timers.current.values()) clearTimeout(timer); timers.current.clear() }, [uid])
  function restore(id: string) {
    setRemoved(previous => { const next = new Set(previous[uid]); next.delete(id); return { ...previous, [uid]: next } })
  }
  function undo(id: string) {
    const timer = timers.current.get(id)
    if (!timer) return
    clearTimeout(timer); timers.current.delete(id); setPending(items => items.filter(item => item !== id)); restore(id)
  }
  async function remove(id: string) {
    if (timers.current.has(id)) return
    setError('')
    setRemoved(previous => ({ ...previous, [uid]: new Set([...previous[uid] ?? [], id]) }))
    setPending(items => [...items, id])
    timers.current.set(id, setTimeout(async () => {
      timers.current.delete(id); setPending(items => items.filter(item => item !== id))
      if (sessionUserKey() !== uid) return
      try {
        const result = await del<{ deleted: boolean }>('missions/' + encodeURIComponent(id))
        if (!result.deleted) throw new Error('No se pudo borrar la misión.')
        void refresh()
      } catch { restore(id); setError('No se pudo borrar la misión. Sigue en tu lista.') }
    }, 5000))
  }
  return { remove, undo, pending, error, dismissError: () => setError(''), isRemoved: (id: string) => removed[uid]?.has(id) ?? false }
}
