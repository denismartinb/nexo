import { useRef, useState } from 'react'
import { post } from '../client'
import type { Mission } from '../mission-types'
import type { Quality } from './use-theme-settings'

type Options = {
  missions: Mission[]; draft: string; quality?: Quality; legacyBrowserTask?: boolean;
  setDraft: React.Dispatch<React.SetStateAction<string>>;
  refetchRoutines: () => Promise<unknown>; refetchAgenda: () => Promise<unknown>; refetchMission: () => Promise<unknown>; openChat: (id?: string) => void;
  activeId?: string; onSent: () => void;
}

export function useBrisaActions(options: Options) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const requestKey = useRef<{ payload: string; key: string } | null>(null)
  const inFlight = useRef(false)
  async function perform(work: () => Promise<unknown>) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true); setError('')
    try { await work() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'No he podido completar la operación.') }
    finally { inFlight.current = false; setBusy(false) }
  }
  function send() {
    const text = options.draft.trim()
    if (!text || busy) return
    const active = options.missions.find(mission => mission.id === options.activeId)
    void perform(async () => {
      if (options.activeId && !active) throw new Error('Espera a que se abra este encargo antes de responder.')
      if (active) {
        await post('missions/' + encodeURIComponent(active.id) + (active.f1 ? '/messages' : '/chat'), { text })
        if (!active.f1) await options.refetchMission()
      } else {
        const browserUrl = options.legacyBrowserTask ? text.match(/https:\/\/[^\s<>]+/)?.[0].replace(/[.,;]+$/, '') : undefined
        if (options.legacyBrowserTask && !browserUrl) throw new Error('Incluye la URL https:// de la web para que pueda abrirla.')
        const payload = { goal: text, ...(browserUrl ? { browserUrl } : options.quality && options.quality !== 'equilibrada' && { quality: options.quality }) }
        const serialized = JSON.stringify(payload)
        if (requestKey.current?.payload !== serialized) requestKey.current = { payload: serialized, key: crypto.randomUUID() }
        const next = await post<{ id: string }>('missions', payload, { 'Idempotency-Key': requestKey.current.key })
        requestKey.current = null
        options.openChat(next.id)
      }
      options.setDraft(current => current.trim() === text ? '' : current)
      options.onSent()
    })
  }
  const resolve = (id: string, choice: string, edit?: string, remember?: boolean) =>
    void perform(() => post('attention/' + encodeURIComponent(id) + '/resolve', { choice, edit, remember }))
  const control = (id: string, action: 'pause' | 'resume' | 'cancel' | 'retry') =>
    void perform(() => post('missions/' + encodeURIComponent(id) + '/control', { action }))
  const resolveEmail = (id: string, choice: 'approve' | 'reject') => void perform(async () => {
    await post('agenda/' + id + '/email', { choice }); await options.refetchAgenda()
  })
  const toggle = (id: string, active: boolean) => void perform(async () => {
    await post('automations/' + id + '/state', { active }); await options.refetchRoutines()
  })
  return { busy, error, setError, send, resolve, control, toggle, resolveEmail }
}
