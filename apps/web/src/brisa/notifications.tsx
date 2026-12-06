import { useEffect, useState } from 'react'
import { post, request, sessionUserKey } from '../client'
import type { Mission } from '../mission-types'
import { approvalDetails } from './approval'
import { preference, savePreference } from './preferences'

const change = 'nexo-notification-preference'
const supported = () => 'Notification' in window && 'serviceWorker' in navigator
const enabled = () => supported() && Notification.permission === 'granted' && preference('notifications', ['on', 'off'], 'off') === 'on'
const announced = new Set<string>()
let pendingRegistration: Promise<ServiceWorkerRegistration> | undefined
function register() {
  return pendingRegistration ??= navigator.serviceWorker.register('/nexo-worker.js')
    .then(() => navigator.serviceWorker.ready)
    .catch(error => { pendingRegistration = undefined; throw error })
}

async function enable() {
  if (!supported() || await Notification.requestPermission() !== 'granted') return false
  const registration = await register()
  const { publicKey } = await request<{ publicKey: string | null }>('me/push')
  if (publicKey && registration.pushManager) {
    try {
      const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0))
      const subscription = await registration.pushManager.getSubscription() ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      await post('me/push', { endpoint: subscription.endpoint, enabled: true })
    } catch {
      savePreference('notifications', 'on')
      window.dispatchEvent(new Event(change))
      return 'foreground'
    }
  }
  savePreference('notifications', 'on')
  window.dispatchEvent(new Event(change))
  return true
}

export function NotificationSettings({ contextual = false }: { contextual?: boolean }) {
  const [active, setActive] = useState(enabled)
  const [message, setMessage] = useState('')
  useEffect(() => {
    const update = () => setActive(enabled())
    window.addEventListener(change, update)
    return () => window.removeEventListener(change, update)
  }, [])
  function toggle() {
    if (active) {
      savePreference('notifications', 'off')
      window.dispatchEvent(new Event(change))
      void navigator.serviceWorker.getRegistration().then(async registration => {
        for (const notification of await registration?.getNotifications() ?? []) notification.close()
        const subscription = await registration?.pushManager?.getSubscription()
        if (subscription) {
          await subscription.unsubscribe()
          await post('me/push', { endpoint: subscription.endpoint, enabled: false })
        }
      }).catch(() => {})
    } else void enable().then(result => setMessage(result === 'foreground'
      ? 'Los avisos funcionan con Nexo abierto, pero no se pudieron activar en segundo plano.'
      : result ? '' : 'Tu navegador no ha concedido permiso.'))
      .catch(() => setMessage('No he podido activar las notificaciones.'))
  }
  if (contextual && (active || !supported() || Notification.permission === 'denied')) return null
  const button = supported() ? <button type="button" className="button secondary" onClick={toggle}>
    {active ? 'Desactivar notificaciones' : 'Activar notificaciones'}</button> : <p>Este navegador no admite notificaciones.</p>
  return contextual ? <div>{button}{message && <p role="status">{message}</p>}</div> : <section className="surface stack">
    <h3>Notificaciones</h3><p>Avisos de aprobación. En segundo plano dependen de tu navegador y de la configuración de Nexo.</p>{button}{message && <p role="status">{message}</p>}
  </section>
}

export function useDecisionNotifications(missions: Mission[], paused: boolean) {
  const [active, setActive] = useState(enabled)
  useEffect(() => {
    const update = () => setActive(enabled())
    window.addEventListener(change, update)
    return () => window.removeEventListener(change, update)
  }, [])
  useEffect(() => {
    if (!active || paused || !enabled()) return
    const user = sessionUserKey()
    for (const mission of missions.filter(item => item.state === 'running' || item.state === 'waiting')) {
      for (const decision of mission.decisions.filter(item => !item.choice && item.expiresAt > Date.now())) {
        const approval = approvalDetails(mission, decision)
        if (!approval.canApprove) continue
        const tag = user + ':' + decision.id + ':' + decision.version
        if (announced.has(tag)) continue
        announced.add(tag)
        const options = { icon: '/nexo-z.svg', tag, body: approval.internal
          ? 'Preparar en privado: ' + approval.node?.title : 'Abre Nexo para revisar la versión antes de activarla.',
          actions: [...(approval.internal ? [{ action: 'approve', title: 'Aprobar' }] : []), { action: 'view', title: 'Ver' }],
          data: { mission: mission.id, decision: approval.internal ? decision.id : undefined, version: decision.version, user } }
        void register().then(registration => {
          if (enabled() && sessionUserKey() === user) return registration.showNotification('Nexo necesita tu OK', options)
        }).catch(() => announced.delete(tag))
      }
    }
  }, [missions, active, paused])
}
