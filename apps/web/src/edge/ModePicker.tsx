import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Bell, CircleAlert, Moon } from 'lucide-react'
import type { NotifyMode } from '@nexo/contracts/v21'
import { settingsKey, useNotificationSettings } from '../brisa/MissionNotifications'
import { post } from '../client'
import s from './EdgeTab.module.css'

const modes = [
  { id: 'all', label: 'Todo', icon: Bell, detail: 'Te aviso de todo: resultados, avances y OK.' },
  { id: 'important', label: 'Solo OK', icon: CircleAlert, detail: 'Solo te aviso cuando necesito tu OK.' },
  { id: 'none', label: 'Silencio', icon: Moon, detail: 'No te molesto. Lo verás al abrir Nexo.' },
] as const

export function ModePicker({ open, show, close }: { open: boolean; show: () => void; close: () => void }) {
  const settings = useNotificationSettings(open)
  const cache = useQueryClient()
  const picker = useRef<HTMLDivElement>(null)
  const start = useRef<{ id: number; x: number; y: number }>(undefined)
  const [saving, setSaving] = useState(false), [error, setError] = useState(false)
  const selected = settings.data?.mode ?? 'all'
  const onClose = useRef(close)
  onClose.current = close
  useEffect(() => {
    if (!open) { setError(false); return }
    const previous = document.activeElement
    picker.current?.focus()
    const outside = (event: PointerEvent) => {
      if (!picker.current?.contains(event.target as Node)) onClose.current()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose.current()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
      if (document.activeElement === document.body && previous instanceof HTMLElement) previous.focus()
    }
  }, [open])
  async function select(mode: NotifyMode) {
    const key = settingsKey()
    setSaving(true); setError(false)
    try {
      cache.setQueryData(key, await post('notifications/mode', { mode }))
      onClose.current()
    } catch { setError(true) }
    finally { setSaving(false) }
  }
  if (!open) return <div className={s.modeGesture} aria-hidden="true"
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return
      start.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
      event.currentTarget.setPointerCapture(event.pointerId)
    }}
    onPointerCancel={() => { start.current = undefined }}
    onPointerUp={event => {
      const point = start.current
      start.current = undefined
      if (point?.id !== event.pointerId) return
      const distance = point.x - event.clientX
      if (distance >= 40 && distance > Math.abs(point.y - event.clientY)) show()
    }} />
  return <div role="dialog" aria-label="Modo de avisos" tabIndex={-1} ref={picker} className={`${s.tab} ${s.mode}`}>
    <fieldset disabled={saving || settings.isPending} aria-label="Modo de avisos">
      {modes.map(({ id, label, icon: Icon }) => <label key={id} data-mode={id} data-selected={selected === id}>
        <input className="sr-only" type="radio" name="notify-mode" value={id} checked={selected === id} onChange={() => void select(id)} />
        <span><Icon size={16} aria-hidden="true" /></span>{label}
      </label>)}
    </fieldset>
    <p>{modes.find(mode => mode.id === selected)?.detail}</p>
    {error && <p role="alert">No se ha guardado el modo. Vuelve a intentarlo.</p>}
  </div>
}
