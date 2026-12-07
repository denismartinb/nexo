import { useEffect, useRef, useState } from 'react'
import type { Mission } from '../mission-types'
import { post, sessionUserKey } from '../client'
import { queuedMessages, readMissionSnapshot, removeQueued, saveMissionSnapshot } from './offline-store'

export function useOfflineMissions(missions: Mission[], online: boolean, enabled: boolean, refresh: () => Promise<unknown>) {
  const uid = sessionUserKey(), [snapshot, setSnapshot] = useState<{ uid: string; items: Mission[] }>(), [queued, setQueued] = useState(0), [retry, setRetry] = useState(0)
  const [error, setError] = useState(false), working = useRef(false), refreshRef = useRef(refresh)
  refreshRef.current = refresh
  useEffect(() => { let active = true; setSnapshot(undefined)
    void readMissionSnapshot(uid).then(items => { if (active) setSnapshot({ uid, items }) }).catch(() => {})
    return () => { active = false }
  }, [uid])
  const signature = JSON.stringify(missions)
  useEffect(() => {
    if (!online || !enabled) return
    const timer = setTimeout(() => { void saveMissionSnapshot(uid, JSON.parse(signature) as Mission[]).catch(() => {}) }, 500)
    return () => clearTimeout(timer)
  }, [signature, uid, online, enabled])
  useEffect(() => {
    let active = true
    async function drain() {
      const items = await queuedMessages(uid)
      if (!active || sessionUserKey() !== uid) return
      setQueued(items.length)
      if (!online || !enabled || working.current || !items.length) return
      working.current = true
      try {
        const send = async () => {
          for (const item of await queuedMessages(uid)) {
            if (!active || sessionUserKey() !== uid || !navigator.onLine) return
            await post(item.path, item.body, { 'Idempotency-Key': item.clientId })
            await removeQueued(uid, item.clientId)
            if (active) setQueued((await queuedMessages(uid)).length)
          }
          if (active) { setError(false); void refreshRef.current() }
        }
        // Two tabs may reconnect at once; the server also deduplicates by clientId.
        if (navigator.locks) await navigator.locks.request('nexo.outbox.' + uid, send)
        else await send()
      } catch { if (active) setError(true) }
      finally { working.current = false }
    }
    const update = () => { void drain().catch(() => { if (active) setError(true) }) }
    update(); window.addEventListener('nexo:outbox', update)
    return () => { active = false; window.removeEventListener('nexo:outbox', update) }
  }, [uid, online, enabled, retry])
  return { missions: online || missions.length ? missions : snapshot?.uid === uid ? snapshot.items : [], queued, error, retry: () => setRetry(value => value + 1) }
}
