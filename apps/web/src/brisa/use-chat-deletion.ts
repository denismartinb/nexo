import { useState } from 'react'
import { del, sessionUserKey } from '../client'

export function useChatDeletion(refresh: () => Promise<unknown>) {
  const uid = sessionUserKey()
  const [removed, setRemoved] = useState<Record<string, ReadonlySet<string>>>({})
  async function remove(id: string) {
    const result = await del<{ deleted: boolean }>('missions/' + encodeURIComponent(id))
    if (!result.deleted) throw new Error('No se pudo borrar el chat.')
    setRemoved(previous => ({ ...previous, [uid]: new Set([...previous[uid] ?? [], id]) }))
    void refresh()
  }
  return { remove, isRemoved: (id: string) => removed[uid]?.has(id) ?? false }
}
