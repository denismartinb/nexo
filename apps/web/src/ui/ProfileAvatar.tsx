import { useEffect, useRef } from 'react'
import { copy } from '../copy/es'
import s from './ProfileAvatar.module.css'

export function ProfileAvatar({ initials = 'N', photo, onClick, onHold, className }: {
  initials?: string; photo?: string | null; onClick: () => void; onHold?: () => void; className: string;
}) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined), held = useRef(false)
  const cancel = () => clearTimeout(timer.current)
  useEffect(() => () => clearTimeout(timer.current), [])
  return <button type="button" className={`${s.button} ${className}`} aria-label={copy.settings} title={copy.settings}
    onClick={event => { if (!held.current || event.detail === 0) onClick(); held.current = false }}
    onPointerDown={event => {
      if (!onHold || !event.isPrimary || event.button !== 0) return
      held.current = false
      timer.current = setTimeout(() => { held.current = true; onHold() }, 550)
    }}
    onPointerCancel={cancel} onPointerUp={cancel} onPointerLeave={cancel}
    onContextMenu={event => { if (onHold) { event.preventDefault(); cancel(); held.current = true; onHold() } }}
    onKeyDown={event => { if (onHold && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) { event.preventDefault(); onHold() } }}>
    {photo ? <img src={'data:image/jpeg;base64,' + photo} alt="" /> : <span aria-hidden="true">{initials}</span>}
  </button>
}
