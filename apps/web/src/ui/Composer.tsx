import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { copy } from '../copy/es'
import s from './Composer.module.css'

const mobileComposer = '(max-width:767px)'
const desktopExample = copy.presets.find(preset => preset.id === 'design')?.text ?? copy.ask
function subscribeToMobileComposer(notify: () => void) {
  const media = matchMedia(mobileComposer)
  media.addEventListener('change', notify)
  return () => media.removeEventListener('change', notify)
}
const isMobileComposer = () => matchMedia(mobileComposer).matches

export function Composer({ value, onChange, onSubmit, busy = false, chat = false, typing, ready = true }: {
  value: string; onChange: (value: string) => void; onSubmit: () => void; busy?: boolean; chat?: boolean;
  typing?: () => void; ready?: boolean;
}) {
  const input = useRef<HTMLTextAreaElement>(null)
  const mobile = useSyncExternalStore(subscribeToMobileComposer, isMobileComposer)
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
      placeholder={chat ? mobile ? 'Pide otra cosa…' : copy.reply : (mobile ? copy.ask : desktopExample) + '…'}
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
