import { useEffect, useRef, useState } from 'react'
import { request, sessionUserKey } from '../client'

export function useChatDeletion(refresh: () => Promise<unknown>) {
  const timers = useRef(new Map<string, number>())
  const [hidden, setHidden] = useState<string[]>([])
  const [pending, setPending] = useState<string[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    const scheduled = timers.current
    return () => { scheduled.forEach(window.clearTimeout); scheduled.clear() }
  }, [])
  function restore(id: string) { setHidden(current => current.filter(value => value !== id)) }
  function undo(id: string) {
    const timer = timers.current.get(id)
    if (timer === undefined) return
    window.clearTimeout(timer)
    timers.current.delete(id)
    setPending(current => current.filter(value => value !== id))
    restore(id)
  }
  function remove(id: string) {
    if (timers.current.has(id)) return
    const user = sessionUserKey()
    setError('')
    setHidden(current => [...current, id])
    setPending(current => [...current, id])
    const timer = window.setTimeout(async () => {
      timers.current.delete(id)
      setPending(current => current.filter(value => value !== id))
      if (user !== sessionUserKey()) { restore(id); return }
      try {
        await request('missions/' + id, { method: 'DELETE' })
      } catch {
        restore(id)
        setError('No he podido borrar el chat. Inténtalo de nuevo.')
        return
      }
      await refresh()
    }, 5000)
    timers.current.set(id, timer)
  }
  return { hidden, pending, error, undo, remove }
}
