import { del, get, set, update } from 'idb-keyval'
import type { Mission } from '../mission-types'
export type QueuedMessage = { clientId: string; path: string; body: unknown; at: number }
const key = (uid: string, kind: string) => 'nexo.v21.' + uid + '.' + kind
export async function queueMessage(uid: string, item: QueuedMessage) {
  await update<QueuedMessage[]>(key(uid, 'outbox'), items => {
    const previous = (items ?? []).filter(entry => entry.clientId !== item.clientId)
    if (previous.length >= 100) throw new Error('La cola está llena. Tu mensaje sigue en el compositor.')
    return [...previous, item]
  })
  window.dispatchEvent(new Event('nexo:outbox'))
}
export async function queuedMessages(uid: string) { return await get<QueuedMessage[]>(key(uid, 'outbox')) ?? [] }
export async function removeQueued(uid: string, clientId: string) {
  await update<QueuedMessage[]>(key(uid, 'outbox'), items => (items ?? []).filter(item => item.clientId !== clientId))
}
export async function saveMissionSnapshot(uid: string, missions: Mission[]) {
  const items = missions.slice(-40).map(mission => ({ ...mission, events: [], chat: mission.chat.slice(-20) }))
  if (JSON.stringify(items).length <= 2_000_000) await set(key(uid, 'missions'), { at: Date.now(), items })
}
export async function readMissionSnapshot(uid: string) {
  const saved = await get<{ at: number; items: Mission[] }>(key(uid, 'missions'))
  return saved && Date.now() - saved.at < 7 * 86400000 ? saved.items : []
}
export async function clearOfflineData(uid: string) {
  await Promise.all(['outbox', 'missions'].map(kind => del(key(uid, kind))))
}
