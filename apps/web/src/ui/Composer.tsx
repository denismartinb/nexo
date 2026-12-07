import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { copy } from '../copy/es'
import { useDictation } from './use-dictation'
import { useComposerExample } from './use-composer-example'
import s from './Composer.module.css'

const mobileComposer = '(max-width:767px)'
function subscribeToMobileComposer(notify: () => void) {
  const media = matchMedia(mobileComposer)
  media.addEventListener('change', notify)
  return () => media.removeEventListener('change', notify)
}
const isMobileComposer = () => matchMedia(mobileComposer).matches

export function Composer({ value, onChange, onSubmit, busy = false, chat = false, typing, ready = true, files, onFiles, placeholder }: {
  value: string; onChange: (value: string) => void; onSubmit: () => void; busy?: boolean; chat?: boolean;
  typing?: () => void; ready?: boolean; files?: File[]; onFiles?: (files: File[]) => void; placeholder?: string;
}) {
  const input = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [fileError, setFileError] = useState('')
  const [focused, setFocused] = useState(false)
  const example = useComposerExample(!chat && !focused && !value)
  const dictation = useDictation(text => { onChange((value.trimEnd() + (value.trim() ? ' ' : '') + text).slice(0, 2000)); typing?.() })
  function addFiles(picked: FileList) {
    const next = [...files ?? [], ...Array.from(picked)]
    if (next.length > 5 || next.reduce((sum, file) => sum + file.size, 0) > 70 * 1024 ||
      next.some(file => !file.size || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}\.(?:pdf|png|jpe?g|gif|webp|xlsx?|ods|csv|tsv|txt|md)$/i.test(file.name)) ||
      new Set(next.map(file => file.name.toLowerCase())).size !== next.length) {
      setFileError('Usa hasta 5 archivos distintos (70 KB en total), con nombres simples y formato PDF, imagen, hoja o texto.')
      return
    }
    setFileError(''); onFiles?.(next)
  }
  const mobile = useSyncExternalStore(subscribeToMobileComposer, isMobileComposer)
  useLayoutEffect(() => {
    const element = input.current
    if (!element) return
    const resize = () => {
      element.style.height = 'auto'
      element.style.height = value ? Math.min(element.scrollHeight, parseFloat(getComputedStyle(element).maxHeight) || element.scrollHeight) + 'px' : getComputedStyle(element).lineHeight
    }
    resize()
    if (chat) return
    let width = element.clientWidth, frame = 0
    const observer = new ResizeObserver(() => {
      if (width === element.clientWidth) return
      width = element.clientWidth
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(resize)
    })
    observer.observe(element)
    return () => { observer.disconnect(); cancelAnimationFrame(frame) }
  }, [value, chat])
  return <><form className={`glass ${s.composer} ${chat ? s.chat : s.home}`} aria-label={chat ? 'Responder a Nexo' : 'Nuevo encargo'}
    onSubmit={event => { event.preventDefault(); if (!busy && ready && (value.trim() || chat && files?.length)) onSubmit() }}>
    <label className="sr-only" htmlFor={chat ? 'chat-goal' : 'goal'}>{copy.ask}</label>
    <textarea id={chat ? 'chat-goal' : 'goal'} ref={input} rows={1} maxLength={2000} value={value}
      placeholder={placeholder ?? (chat ? mobile ? 'Pide otra cosa…' : copy.reply : example)}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      onChange={event => { onChange(event.target.value); typing?.() }}
      onKeyDown={event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault(); event.currentTarget.form?.requestSubmit()
        }
      }} />
    {onFiles && <><input hidden id={chat ? 'chat-attachments' : undefined} ref={picker} type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.xlsx,.xls,.ods,.csv,.tsv,.txt,.md"
      onChange={event => { if (event.target.files) addFiles(event.target.files); event.target.value = '' }} />
      <button className={s.tool} type="button" disabled={busy} aria-label="Adjuntar archivos" title="Adjuntar archivos al workspace" onClick={() => picker.current?.click()}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 13l6-6a2 2 0 0 1 3 3l-8 8a4 4 0 0 1-6-6l9-9a6 6 0 0 1 9 8l-9 9" /></svg>
      </button></>}
    {dictation.supported && <button className={s.tool} type="button" disabled={busy} aria-label="Dictar mensaje" title="Dictar mensaje" aria-pressed={dictation.recording} onClick={dictation.toggle}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2" width="6" height="13" rx="3" /><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3" /></svg>
    </button>}
    <button type="submit" disabled={busy || !ready || !(value.trim() || chat && files?.length)} aria-label={copy.send} aria-busy={busy}>
      <span>{busy ? 'Pidiendo…' : copy.send}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
    </button>
  </form>{(fileError || dictation.error) && <p role="alert">{fileError || dictation.error}</p>}
    {!!files?.length && <ul className={s.files} aria-label="Adjuntos">{files.map(file => <li key={file.name}>{file.name}
      <button disabled={busy} type="button" aria-label={'Quitar ' + file.name} onClick={() => { setFileError(''); onFiles?.(files.filter(item => item !== file)) }}>×</button>
    </li>)}</ul>}</>
}
