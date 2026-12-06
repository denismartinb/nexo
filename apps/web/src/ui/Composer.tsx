import { useLayoutEffect, useRef } from 'react'
import { copy } from '../copy/es'
import s from './Composer.module.css'

export function Composer({ value, onChange, onSubmit, busy = false, chat = false, typing, ready = true }: {
  value: string; onChange: (value: string) => void; onSubmit: () => void; busy?: boolean; chat?: boolean;
  typing?: () => void; ready?: boolean;
}) {
  const input = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const element = input.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = value ? Math.min(element.scrollHeight, parseFloat(getComputedStyle(element).maxHeight) || element.scrollHeight) + 'px' : getComputedStyle(element).lineHeight
  }, [value])
  return <form className={`${s.composer} ${chat ? s.chat : s.home}`} aria-label={chat ? 'Responder a Nexo' : 'Nuevo encargo'}
    onSubmit={event => { event.preventDefault(); if (!busy && ready && value.trim()) onSubmit() }}>
    <label className="sr-only" htmlFor={chat ? 'chat-goal' : 'goal'}>{copy.ask}</label>
    <textarea id={chat ? 'chat-goal' : 'goal'} ref={input} rows={1} maxLength={2000} value={value}
      placeholder={chat ? copy.reply : 'Escribe aquí tu encargo…'}
      onChange={event => { onChange(event.target.value); typing?.() }}
      onKeyDown={event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault(); event.currentTarget.form?.requestSubmit()
        }
      }} />
    <button type="submit" disabled={busy || !ready || !value.trim()} aria-label={copy.send} aria-busy={busy}>
      <span>{busy ? 'Pidiendo…' : copy.send}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
    </button>
  </form>
}
