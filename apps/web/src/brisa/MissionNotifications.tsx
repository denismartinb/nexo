import { useState } from 'react'
import s from './Brisa.module.css'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { optionalRequest, post, sessionUserKey } from '../client'

const labels = {
  attention: 'Misiones que necesitan mi atención',
  completed: 'Misiones completadas',
  failed: 'Misiones que no se pudieron completar',
  budget: 'Avisos al llegar al 80 % del presupuesto',
}
type Kind = keyof typeof labels
type Settings = { preferences: Record<Kind, boolean>; publicKey: string | null }
const supported = () => 'serviceWorker' in navigator && 'Notification' in window && 'PushManager' in window
function settingsKey() { return ['brisa', sessionUserKey(), 'notifications'] }
function useNotificationSettings(enabled: boolean) {
  return useQuery({ queryKey: settingsKey(), queryFn: async ({ signal }) => await optionalRequest<Settings>('notifications', { signal }) ?? null, enabled })
}
async function subscribe(publicKey: string) {
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('El navegador no concedió permiso para las notificaciones.')
  const worker = await navigator.serviceWorker.register('/nexo-sw.js')
  const registration = worker.active ? worker : await navigator.serviceWorker.ready
  const applicationServerKey = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0))
  const previous = await registration.pushManager.getSubscription()
  const previousKey = previous?.options.applicationServerKey && new Uint8Array(previous.options.applicationServerKey)
  if (previous && !(previousKey?.length === applicationServerKey.length && previousKey.every((byte, i) => byte === applicationServerKey[i]))) await previous.unsubscribe()
  const subscription = await registration.pushManager.getSubscription() ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })
  const { endpoint, keys } = subscription.toJSON()
  await post('notifications/subscriptions', { endpoint, keys })
}

function PushControl({ publicKey, onDone }: { publicKey: string; onDone?: () => void }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  return <><button type="button" className="button" disabled={busy} onClick={async () => {
    setBusy(true); setMessage('')
    try { await subscribe(publicKey); setMessage('Avisos del navegador activados.'); onDone?.() }
    catch (error) { setMessage(error instanceof Error ? error.message : 'No se pudieron activar los avisos.') }
    finally { setBusy(false) }
  }}>Activar avisos del navegador</button>{message && <p role="status">{message}</p>}</>
}

export function MissionNotificationPrompt({ waiting }: { waiting: boolean }) {
  const canAsk = supported() && window.Notification.permission === 'default'
  const key = 'nexo.notifications.prompt.' + sessionUserKey()
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(key) === '1')
  const settings = useNotificationSettings(canAsk && waiting && !dismissed)
  if (!canAsk || !waiting || dismissed || !settings.data?.publicKey || !settings.data.preferences.attention) return null
  const close = () => { localStorage.setItem(key, '1'); setDismissed(true) }
  return <aside className="surface stack" aria-label="Avisos de misión">
    <p>¿Quieres que Nexo te avise cuando una misión necesite tu atención, incluso con esta pestaña cerrada?</p>
    <PushControl publicKey={settings.data.publicKey} onDone={close} />
    <button type="button" className="button" onClick={close}>Ahora no</button>
  </aside>
}

export function NotificationSettings() {
  const query = useNotificationSettings(true)
  const settings = query.data
  const cache = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function change(kind: Kind, enabled: boolean) {
    setBusy(true); setError('')
    try { cache.setQueryData(settingsKey(), await post<Settings>('notifications/preferences', { kind, enabled })) }
    catch { setError('No se pudo guardar la preferencia.') }
    finally { setBusy(false) }
  }
  if (settings === null) return null
  return <section className="surface stack"><h3>Notificaciones</h3>
    {settings ? (Object.keys(labels) as Kind[]).map(kind => <button key={kind} type="button" role="switch"
      className={s.settingsSwitch} aria-checked={settings.preferences[kind]} disabled={busy}
      onClick={() => void change(kind, !settings.preferences[kind])}>{labels[kind]}<span aria-hidden="true" /></button>)
      : query.isError ? <button type="button" className="button" onClick={() => void query.refetch()}>Reintentar cargar avisos</button> : <p role="status">Leyendo tus avisos…</p>}
    {error && <p role="alert">{error}</p>}
    {settings?.publicKey && supported() && <PushControl publicKey={settings.publicKey} />}
  </section>
}
